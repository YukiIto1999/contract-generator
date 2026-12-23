import type { HttpParameter } from "../../model/binding-model.js";
import type { Operation } from "../../model/contract-model.js";
import { inputOf } from "./acceptance.js";
import type { CSharpContext } from "./context.js";
import { formParts, requestShape, type RequestShape } from "./http-request-codec.js";
import { essenceOf, lines, pascal, pointerLiteral, quote } from "./naming.js";
import { opName } from "./outcome-codecs.js";

/** Statement that rejects the request before decoding
 * @param path - Pointer literal
 * @param rule - Rule literal
 * @returns Return statement of a failed acceptance
 */
function rejection(path: string, rule: string): string {
  return `return global::TypeModeling.Domain.Result.Failed(HttpWire.Reject(${path}, ${quote(rule)}));`;
}

/** Declared multipart/form-data part size limits by part name
 * @param c - Target context
 * @param operation - Operation with a multipart request body
 * @returns C# dictionary expression mapping each limited wire name to its largest accepted body in bytes
 */
function formLimits(c: CSharpContext, operation: Operation): string {
  const body = operation.http!.body;
  const input = inputOf(c, operation);
  const entries =
    body.kind !== "multipart"
      ? []
      : body.parts.flatMap((part) =>
          part.maxBytes === undefined
            ? []
            : [
                `[${quote(input.fields.find((field) => field.name === part.parameter)!.wireName)}] = ${part.maxBytes}`,
              ],
        );
  return `new global::System.Collections.Generic.Dictionary<string, int>(global::System.StringComparer.Ordinal) { ${entries.join(", ")} }`;
}

/** Native HTTP extraction of one placed parameter
 * @param c - Target context
 * @param operation - Operation
 * @param parameter - Placement
 * @returns Statements over the native request and route values
 */
function placedParameter(c: CSharpContext, operation: Operation, parameter: HttpParameter): string {
  const field = inputOf(c, operation).fields.find((f) => f.name === parameter.parameter)!;
  const suffix = pascal(field.name);
  const pointer = pointerLiteral(field.wireName);
  const read = {
    path: `pathValues.GetValueOrDefault(${quote(parameter.wireName)})`,
    query: `HttpWire.Query(request.RequestUri, ${quote(parameter.wireName)}, out duplicate${suffix})`,
    header: `request.Headers.TryGetValues(${quote(parameter.wireName)}, out var h${suffix}) ? h${suffix}.FirstOrDefault() : null`,
  }[parameter.location];
  const bad = rejection(pointer, "format");
  return lines(
    `bool duplicate${suffix} = false;`,
    `string? p${suffix} = ${read};`,
    parameter.location === "header" &&
      `if (request.Headers.TryGetValues(${quote(parameter.wireName)}, out var all${suffix}) && all${suffix}.Skip(1).Any()) duplicate${suffix} = true;`,
    `if (duplicate${suffix}) ${bad}`,
  );
}

/** Body bytes read within the declared request body limit
 * @param operation - Operation
 * @returns Statements that bind `rawBytes`, or reject a body beyond the limit without reading past it
 */
function readBody(operation: Operation): string {
  const limit = operation.http!.maxBodyBytes;
  if (limit === undefined)
    return "byte[] rawBytes = request.Content is null ? [] : await request.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false);";
  return `if (await HttpWire.Bounded(request.Content, ${limit}, cancellationToken).ConfigureAwait(false) is not byte[] rawBytes) ${rejection('""', "maxBytes")}`;
}

/** Body bytes, text and media-type checks before the placed parameters are read
 * @param c - Target context
 * @param operation - Operation
 * @param shape - Body shape
 * @returns Statements that bind `rawBytes` and, for text and form bodies, `text`
 */
function bodyChecks(c: CSharpContext, operation: Operation, shape: RequestShape): string {
  const http = operation.http!;
  if (shape === "multipart")
    return lines(
      readBody(operation),
      `if (HttpWire.Essence(request.Content?.Headers.ContentType?.ToString()) != "multipart/form-data") ${rejection('""', "type")}`,
      `if (HttpWire.FormDocument(rawBytes, request.Content?.Headers.ContentType?.ToString(), ${formParts(c, operation)}, ${formLimits(c, operation)}, ${c.model.maxJsonDepth}, out var text, out var formRule) is string formPath) return global::TypeModeling.Domain.Result.Failed(HttpWire.Reject(formPath, formRule));`,
    );
  return lines(
    readBody(operation),
    shape !== "binary" && `if (!HttpWire.Utf8(rawBytes, out var text)) ${rejection('""', "json")}`,
    shape === "none"
      ? `if (text.Length != 0) ${rejection('""', "type")}`
      : `if (request.Content is not null && HttpWire.Essence(request.Content.Headers.ContentType?.ToString()) != ${quote(essenceOf(http.requestMediaType))}) ${rejection('""', "type")}`,
  );
}

/** Completion of the input from the mapped parameters and the body
 * @param c - Target context
 * @param operation - Operation
 * @param shape - Body shape
 * @returns Return statement that decodes the input
 */
function decodeStatement(c: CSharpContext, operation: Operation, shape: RequestShape): string {
  const input = inputOf(c, operation);
  const arguments_ = operation.http!.parameters.map((parameter) => {
    const field = input.fields.find((field) => field.name === parameter.parameter)!;
    return `p${pascal(field.name)}`;
  });
  if (shape === "parameters" || shape === "multipart") arguments_.push("text");
  if (shape === "member") arguments_.push("request.Content is null ? null : text");
  if (shape === "binary")
    arguments_.push(
      "global::System.Collections.Immutable.ImmutableArray.CreateRange(rawBytes)",
      "request.Content is not null",
    );
  return `return ${opName(operation, "HttpRequestCodec")}.DecodeRequest(${arguments_.join(", ")});`;
}

/** Provider-side request acceptance up to the completed input
 * @param c - Target context
 * @param operation - Operation
 * @returns Statements of the asynchronous acceptance body
 */
export function acceptRequest(c: CSharpContext, operation: Operation): string {
  const http = operation.http!;
  const shape = requestShape(c, operation);
  return lines(
    "cancellationToken.ThrowIfCancellationRequested();",
    bodyChecks(c, operation, shape),
    `if (request.RequestUri is null || !HttpWire.Route(${quote(http.path)}, request.RequestUri.AbsolutePath, out var pathValues)) ${rejection('""', "format")}`,
    ...http.parameters.map((parameter) => placedParameter(c, operation, parameter)),
    decodeStatement(c, operation, shape),
  );
}
