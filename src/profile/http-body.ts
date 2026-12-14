import type { Field, ObjectType, TypeUse } from "../model/contract-model.js";
import type { HttpBody, MultipartPart } from "../model/binding-model.js";
import type { BindingContext, RouteDeclaration } from "./binding-context.js";
import { compareText } from "../model/ordering.js";
import { hasControlCharacter, isBytes } from "./http-tokens.js";

/** Request body ownership with the media type that identifies it */
export interface CompiledBody {
  /** Body placement */
  readonly body: HttpBody;
  /** Declared body media type */
  readonly requestMediaType: string;
}

/** Methods whose request carries the remaining parameters as a body unless stated otherwise */
const bodyMethods: readonly string[] = ["POST", "PUT", "PATCH"];

/** Media type of a JSON object or JSON value body */
const jsonMediaType = "application/json";

/** Media type of a raw byte sequence body */
const binaryMediaType = "application/octet-stream";

/** Media type of a body whose remaining parameters are form parts */
const multipartMediaType = "multipart/form-data";

/**
 * Request body ownership and the complete placement of every input
 * @param context - Binding context of the operation
 * @param route - Route declaration holding the body selector
 * @param method - Uppercase HTTP method
 * @param placed - Input names that have a placement outside the body
 * @returns Body placement and media type
 */
export function compileBody(
  context: BindingContext,
  route: RouteDeclaration,
  method: string,
  placed: ReadonlySet<string>,
): CompiledBody {
  const selector = route.value.body ?? (bodyMethods.includes(method) ? "*" : "-");
  const multipart = context.metadata.multipart;
  if (multipart.length > 1)
    context.issue(
      "duplicate-multipart-body",
      multipart[1]!.target,
      "An operation declares @httpMultipart at most once",
    );
  if (multipart.length > 0 && selector !== "*")
    context.issue(
      "multipart-body-selector",
      multipart[0]!.target,
      "A multipart/form-data body carries the remaining parameters, so its @httpBinding body selector is *",
    );
  if (selector === "*" && multipart.length > 0)
    return {
      body: { kind: "multipart", parts: multipartParts(context, multipart[0]!, placed) },
      requestMediaType: multipartMediaType,
    };
  if (selector === "*") return { body: { kind: "parameters" }, requestMediaType: jsonMediaType };
  if (selector === "-") {
    checkEveryInputPlaced(context, placed, undefined);
    return { body: { kind: "none" }, requestMediaType: jsonMediaType };
  }
  const compiled = parameterBody(context, route, selector, placed);
  checkEveryInputPlaced(context, placed, selector);
  return compiled;
}

/**
 * Single-parameter body with its media type and exclusivity rules
 * @param context - Binding context of the operation
 * @param route - Route declaration holding the body selector
 * @param selector - Name of the input that is the body
 * @param placed - Input names that have a placement outside the body
 * @returns Body placement and media type
 */
function parameterBody(
  context: BindingContext,
  route: RouteDeclaration,
  selector: string,
  placed: ReadonlySet<string>,
): CompiledBody {
  const body: HttpBody = { kind: "parameter", parameter: selector };
  const field = context.input.fields.find((candidate) => candidate.name === selector);
  if (!field) {
    context.issue(
      "unknown-body-parameter",
      route.target,
      `No body parameter named ${JSON.stringify(selector)}`,
    );
    return { body, requestMediaType: jsonMediaType };
  }
  if (placed.has(selector)) {
    context.issue(
      "duplicate-body-placement",
      route.target,
      `Body parameter ${selector} is also mapped outside the body`,
    );
    return { body, requestMediaType: jsonMediaType };
  }
  if (!isBytes(field.type, context.types)) return { body, requestMediaType: jsonMediaType };
  if (field.type.nullable)
    context.issue(
      "nullable-binary-body",
      route.target,
      "A raw binary request body cannot distinguish JSON null from bytes",
    );
  return { body, requestMediaType: binaryMediaType };
}

/**
 * One part per remaining input with its part kind and the rules that give each a single wire form
 * @param context - Binding context of the operation
 * @param target - @httpMultipart declaration target
 * @param placed - Input names that have a placement outside the body
 * @returns Parts in canonical input order
 */
function multipartParts(
  context: BindingContext,
  declaration: BindingContext["metadata"]["multipart"][number],
  placed: ReadonlySet<string>,
): MultipartPart[] {
  const { target, value: limits } = declaration;
  const parts: MultipartPart[] = [];
  const names = new Set<string>();
  for (const field of context.input.fields) {
    if (placed.has(field.name)) continue;
    names.add(field.wireName);
    if (/["\\]/.test(field.wireName) || hasControlCharacter(field.wireName))
      context.issue(
        "invalid-part-name",
        target,
        `Part name ${JSON.stringify(field.wireName)} cannot be a quoted Content-Disposition name without quote, backslash or control characters`,
      );
    const part = multipartPart(context, target, field);
    const maxBytes = Object.hasOwn(limits, field.wireName) ? limits[field.wireName] : undefined;
    parts.push(maxBytes === undefined ? part : { ...part, maxBytes });
  }
  for (const [name, maxBytes] of Object.entries(limits).sort(([left], [right]) =>
    compareText(left, right),
  )) {
    if (!names.has(name))
      context.issue(
        "unknown-part-limit",
        target,
        `No multipart part named ${JSON.stringify(name)} receives the size limit`,
      );
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      context.issue(
        "invalid-part-limit",
        target,
        `The size limit of part ${JSON.stringify(name)} must be a positive number of bytes`,
      );
  }
  return parts;
}

/**
 * Part kind of one remaining input
 * @param context - Binding context of the operation
 * @param target - @httpMultipart declaration target
 * @param field - Remaining input carried as parts
 * @returns Part description
 */
function multipartPart(
  context: BindingContext,
  target: RouteDeclaration["target"],
  field: Field,
): MultipartPart {
  const type = context.types.get(field.type.id);
  const element = type?.kind === "array" ? type.element : undefined;
  const elementType = element && context.types.get(element.id);
  if (elementType?.kind === "object" && elementType.filePart) {
    checkFilePart(context, target, elementType);
    if (field.optional || field.type.nullable || element!.nullable)
      context.issue(
        "ambiguous-repeated-part",
        target,
        `Repeated file part ${field.name} must be required and non-nullable with non-nullable elements: zero parts are the empty array`,
      );
    return { parameter: field.name, kind: "file", repeated: true };
  }
  if (type?.kind === "object" && type.filePart) {
    checkFilePart(context, target, type);
    if (field.type.nullable)
      context.issue(
        "nullable-file-part",
        target,
        `File part ${field.name} cannot be nullable: null has no file part form`,
      );
    return { parameter: field.name, kind: "file", repeated: false };
  }
  if (type?.kind === "scalar" || type?.kind === "literal" || type?.kind === "enum") {
    if (field.type.nullable)
      context.issue(
        "nullable-text-part",
        target,
        `Text part ${field.name} cannot be nullable: null has no text/plain form`,
      );
    return { parameter: field.name, kind: "text", repeated: false };
  }
  return { parameter: field.name, kind: "json", repeated: false };
}

/**
 * File part shape: exactly a required string contentType, a string filename and required base64 bytes contents, each named as on the wire
 * @param context - Binding context of the operation
 * @param target - @httpMultipart declaration target
 * @param type - @filePart object
 */
function checkFilePart(
  context: BindingContext,
  target: RouteDeclaration["target"],
  type: ObjectType,
): void {
  const named = (name: string): Field | undefined =>
    type.fields.find((field) => field.name === name && field.wireName === name);
  const contentType = named("contentType");
  const filename = named("filename");
  const contents = named("contents");
  const contentsType = contents && context.types.get(contents.type.id);
  const valid =
    type.fields.length === (filename ? 3 : 2) &&
    contentType !== undefined &&
    !contentType.optional &&
    isStringDomain(context, contentType.type) &&
    (filename === undefined || isStringDomain(context, filename.type)) &&
    contents !== undefined &&
    !contents.optional &&
    !contents.type.nullable &&
    contentsType?.kind === "scalar" &&
    contentsType.scalar === "bytes" &&
    (contents.type.encodings?.http ?? contentsType.encodings.http) === "base64";
  if (!valid)
    context.issue(
      "invalid-file-part",
      target,
      `@filePart ${type.name} must have exactly a required string contentType, a string filename and a required non-nullable base64 bytes contents, each without an encoded name`,
    );
}

/**
 * Non-nullable string value domain
 * @param context - Binding context of the operation
 * @param use - Field value
 * @returns Whether every value is a string
 */
function isStringDomain(context: BindingContext, use: TypeUse): boolean {
  const type = context.types.get(use.id);
  if (use.nullable || type === undefined) return false;
  if (type.kind === "scalar") return type.scalar === "string";
  if (type.kind === "literal") return type.value.kind === "string";
  return type.kind === "enum" && type.members.every((member) => member.value.kind === "string");
}

/**
 * Every input needs a placement outside the body unless it is the body itself
 * @param context - Binding context of the operation
 * @param placed - Input names that have a placement outside the body
 * @param bodyParameter - Name of the body input, when a single parameter is the body
 */
function checkEveryInputPlaced(
  context: BindingContext,
  placed: ReadonlySet<string>,
  bodyParameter: string | undefined,
): void {
  for (const field of context.input.fields) {
    if (!placed.has(field.name) && field.name !== bodyParameter)
      context.issue(
        "missing-parameter-binding",
        context.operation,
        `Input ${field.name} has no HTTP placement`,
      );
  }
}
