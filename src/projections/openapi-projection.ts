import type { HttpBinding, HttpSecurityScheme } from "../model/binding-model.js";
import type { ContractModel, Operation } from "../model/contract-model.js";
import { httpDefinitions, inputFields, requestBody } from "./openapi-payload.js";
import { responseSchemas } from "./openapi-responses.js";
import { projectionLimitations, type JsonObject, type NodeIndex } from "./reference-document.js";
import { useSchema } from "./schema-projection.js";
import { compareText } from "../model/ordering.js";

/** Parameters placed outside the request body
 * @param operation - Public operation
 * @param http - Resolved HTTP binding
 * @param types - Complete interpreted node index
 * @returns OpenAPI parameter entries in binding order
 * @throws {@link Error} The binding places a parameter the operation does not declare
 */
function placedParameters(operation: Operation, http: HttpBinding, types: NodeIndex): JsonObject[] {
  const fields = new Map(inputFields(operation, types).map((field) => [field.name, field]));
  return http.parameters.map((parameter) => {
    const field = fields.get(parameter.parameter);
    if (field === undefined) throw new Error("Unresolved HTTP parameter: " + parameter.parameter);
    return {
      name: parameter.wireName,
      in: parameter.location,
      required: parameter.location === "path" || !field.optional,
      schema: useSchema(field.type, "http", types, httpDefinitions),
    };
  });
}

/** One published HTTP operation
 * @param operation - Public operation
 * @param http - Resolved HTTP binding
 * @param types - Complete interpreted node index
 * @returns OpenAPI operation object
 */
function operationItem(operation: Operation, http: HttpBinding, types: NodeIndex): JsonObject {
  const parameters = placedParameters(operation, http, types);
  const body = requestBody(operation, http, types);
  return {
    operationId: operation.id,
    ...(operation.description === "" ? {} : { description: operation.description }),
    ...(parameters.length === 0 ? {} : { parameters }),
    ...(body === undefined ? {} : { requestBody: body }),
    responses: responseSchemas(operation, http, types),
    ...(http.security.length === 0
      ? {}
      : {
          security: http.security.map((schemes) =>
            Object.fromEntries(schemes.map((scheme) => [scheme.name, []])),
          ),
        }),
    ...(operation.writeBackOf === undefined
      ? {}
      : { "x-contract-write-back-sources": operation.writeBackOf }),
  };
}

/** OpenAPI security scheme object of one credential scheme
 * @param scheme - Credential scheme named by a requirement
 * @returns Security scheme object with its description when documented
 */
function securitySchemeObject(scheme: HttpSecurityScheme): JsonObject {
  const shape =
    scheme.kind === "bearer"
      ? { type: "http", scheme: "bearer" }
      : { type: "apiKey", in: scheme.location, name: scheme.wireName };
  return scheme.description === "" ? shape : { ...shape, description: scheme.description };
}

/** HTTP exploration document without complete-validation claims
 * @param model - Complete public contract
 * @param types - Complete interpreted node index
 * @returns OpenAPI reference projection
 */
export function openApiDocument(model: ContractModel, types: NodeIndex): JsonObject {
  const paths: Record<string, JsonObject> = {};
  const schemes = new Map<string, HttpSecurityScheme>();
  for (const operation of model.operations) {
    const http = operation.http;
    if (http === undefined) continue;
    const route = paths[http.path] ?? {};
    route[http.method.toLowerCase()] = operationItem(operation, http, types);
    paths[http.path] = route;
    for (const scheme of http.security.flat()) schemes.set(scheme.name, scheme);
  }
  const securitySchemes = [...schemes.keys()]
    .sort(compareText)
    .map((name) => [name, securitySchemeObject(schemes.get(name)!)] as const);
  return {
    openapi: "3.1.0",
    info: {
      title: model.namespace,
      version: "0.0.0",
      description: "Reference projection only; the version is not an API release identifier",
    },
    paths,
    ...(securitySchemes.length === 0
      ? {}
      : { components: { securitySchemes: Object.fromEntries(securitySchemes) } }),
    "x-contract-generator-purpose": "reference-only",
    "x-contract-limitations": projectionLimitations(model),
  };
}
