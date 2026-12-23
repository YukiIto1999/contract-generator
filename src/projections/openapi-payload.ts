import type { HttpBinding, MultipartPart } from "../model/binding-model.js";
import type { Field, Literal, Operation, TypeUse } from "../model/contract-model.js";
import { requiredNode, type JsonObject, type NodeIndex } from "./reference-document.js";
import { objectSchema, useSchema } from "./schema-projection.js";

/** Definition location of the HTTP schema document as seen from the OpenAPI document */
export const httpDefinitions = "../schemas/http.schema.json#/$defs/";

/** JSON media type membership
 * @param mediaType - Declared media type with optional parameters
 * @returns Whether the body is a JSON text rather than raw bytes
 */
export function isJsonMediaType(mediaType: string): boolean {
  const essence = mediaType.split(";", 1)[0]?.trim().toLowerCase();
  return essence === "application/json" || essence?.endsWith("+json") === true;
}

/** Canonical operation parameter lookup
 * @param operation - Public operation
 * @param types - Complete interpreted node index
 * @returns Operation parameter object fields
 * @throws {@link Error} The operation input is not an object node
 */
export function inputFields(operation: Operation, types: NodeIndex): readonly Field[] {
  const input = requiredNode(types, operation.input);
  if (input.kind !== "object") throw new Error("An operation input must be an object");
  return input.fields;
}

/** Body schema for a payload declared with a media type
 * @param use - Resolved payload type use
 * @param mediaType - Declared body media type
 * @param types - Complete interpreted node index
 * @returns Raw binary schema for bytes under a non-JSON media type, otherwise the JSON value schema
 */
export function payloadSchema(use: TypeUse, mediaType: string, types: NodeIndex): JsonObject {
  const node = requiredNode(types, use.id);
  if (node.kind === "scalar" && node.scalar === "bytes" && !isJsonMediaType(mediaType))
    return { type: "string", format: "binary" };
  return useSchema(use, "http", types, httpDefinitions);
}

/** Request body that is exactly one operation parameter
 * @param operation - Public operation
 * @param http - Resolved HTTP binding
 * @param parameter - Canonical name of the body parameter
 * @param types - Complete interpreted node index
 * @returns Request body reference for the parameter
 * @throws {@link Error} The binding names a body parameter the operation does not declare
 */
function parameterBody(
  operation: Operation,
  http: HttpBinding,
  parameter: string,
  types: NodeIndex,
): JsonObject {
  const field = inputFields(operation, types).find((candidate) => candidate.name === parameter);
  if (field === undefined) throw new Error("Unresolved body parameter: " + parameter);
  return {
    required: !field.optional,
    content: {
      [http.requestMediaType]: { schema: payloadSchema(field.type, http.requestMediaType, types) },
    },
  };
}

/** Request body made of every parameter that is not placed elsewhere
 * @param operation - Public operation
 * @param http - Resolved HTTP binding
 * @param types - Complete interpreted node index
 * @returns Request body reference for the remaining parameters
 */
function objectBody(operation: Operation, http: HttpBinding, types: NodeIndex): JsonObject {
  const placed = new Set(http.parameters.map((parameter) => parameter.parameter));
  const members = inputFields(operation, types).filter((field) => !placed.has(field.name));
  return {
    required: true,
    content: {
      [http.requestMediaType]: {
        schema: objectSchema(members, "http", types, httpDefinitions),
      },
    },
  };
}

/** Media types a file part admits, as one OpenAPI encoding contentType list
 * @param field - Operation input carried as a file part or a repeated file part
 * @param types - Complete interpreted node index
 * @returns Comma-separated media types of a closed contentType domain, absent for an open string
 */
function filePartMediaTypes(field: Field, types: NodeIndex): string | undefined {
  const node = requiredNode(types, field.type.id);
  const file = node.kind === "array" ? requiredNode(types, node.element.id) : node;
  if (file.kind !== "object") return undefined;
  const contentType = file.fields.find((member) => member.name === "contentType");
  if (contentType === undefined) return undefined;
  const domain = requiredNode(types, contentType.type.id);
  if (domain.kind === "literal") return mediaType(domain.value);
  if (domain.kind === "enum")
    return domain.listed
      .map((name) => mediaType(domain.members.find((member) => member.name === name)!.value))
      .join(", ");
  return undefined;
}

/** Item count bounds of a repeated file part, combining the use-site and array declarations as both apply
 * @param field - Operation parameter of the repeated file part
 * @param types - Complete interpreted node index
 * @returns The tighter minItems and maxItems that are declared
 */
function fileCountSchema(field: Field, types: NodeIndex): JsonObject {
  const node = requiredNode(types, field.type.id);
  const declared =
    node.kind === "array" ? [field.type.constraints, node.constraints] : [field.type.constraints];
  const minimums = declared.flatMap((constraints) => constraints.minItems ?? []);
  const maximums = declared.flatMap((constraints) => constraints.maxItems ?? []);
  return {
    ...(minimums.length > 0 ? { minItems: Math.max(...minimums) } : {}),
    ...(maximums.length > 0 ? { maxItems: Math.min(...maximums) } : {}),
  };
}

/** Media type spelled by a contentType literal
 * @param literal - Literal of a file part contentType, which the HTTP profile admits only as a string
 * @returns The literal string
 * @throws {@link Error} The literal is not a string
 */
function mediaType(literal: Literal): string {
  if (literal.kind !== "string") throw new Error("A file part contentType is a string");
  return literal.value;
}

/** multipart/form-data request body: file parts are binary properties carrying the media types of a closed contentType and the item counts of a repeated part, and JSON parts carry their part media type
 * @param operation - Public operation
 * @param http - Resolved HTTP binding
 * @param parts - Declared parts in canonical order
 * @param types - Complete interpreted node index
 * @returns Request body reference for the form
 */
function multipartBody(
  operation: Operation,
  http: HttpBinding,
  parts: readonly MultipartPart[],
  types: NodeIndex,
): JsonObject {
  const fields = inputFields(operation, types);
  const members = parts.map((part) => fields.find((field) => field.name === part.parameter)!);
  const schema = objectSchema(members, "http", types, httpDefinitions);
  const properties = schema.properties as JsonObject;
  const binary: JsonObject = { type: "string", format: "binary" };
  const encoding: Record<string, JsonObject> = {};
  for (const [index, part] of parts.entries()) {
    const name = members[index]!.wireName;
    if (part.kind === "file") {
      const { description } = properties[name] as JsonObject;
      properties[name] = {
        ...(part.repeated
          ? { type: "array", items: binary, ...fileCountSchema(members[index]!, types) }
          : binary),
        ...(description === undefined ? {} : { description }),
      };
      const mediaTypes = filePartMediaTypes(members[index]!, types);
      if (mediaTypes !== undefined) encoding[name] = { contentType: mediaTypes };
    } else if (part.kind === "json") encoding[name] = { contentType: "application/json" };
  }
  return {
    required: true,
    content: {
      [http.requestMediaType]: {
        schema,
        ...(Object.keys(encoding).length > 0 ? { encoding } : {}),
      },
    },
  };
}

/** OpenAPI body projection for the declared HTTP placement, carrying the declared request body limit as x-contract-max-body-bytes
 * @param operation - Public operation
 * @param http - Resolved HTTP binding
 * @param types - Complete interpreted node index
 * @returns Request body reference or absence of a body
 */
export function requestBody(
  operation: Operation,
  http: HttpBinding,
  types: NodeIndex,
): JsonObject | undefined {
  const body = bodyOf(operation, http, types);
  return body === undefined || http.maxBodyBytes === undefined
    ? body
    : { ...body, "x-contract-max-body-bytes": http.maxBodyBytes };
}

/** OpenAPI body of the declared HTTP placement
 * @param operation - Public operation
 * @param http - Resolved HTTP binding
 * @param types - Complete interpreted node index
 * @returns Request body reference or absence of a body
 */
function bodyOf(operation: Operation, http: HttpBinding, types: NodeIndex): JsonObject | undefined {
  switch (http.body.kind) {
    case "none":
      return undefined;
    case "parameter":
      return parameterBody(operation, http, http.body.parameter, types);
    case "parameters":
      return objectBody(operation, http, types);
    case "multipart":
      return multipartBody(operation, http, http.body.parts, types);
  }
}
