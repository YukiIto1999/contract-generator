import type { HttpParameter, HttpResult } from "../../model/binding-model.js";
import type { ObjectType, Operation, Outcome } from "../../model/contract-model.js";
import { compareText } from "../../model/ordering.js";
import { inputOf } from "./acceptance.js";
import {
  binaryOutcome,
  communicationReturn,
  decodeOutcome,
  mismatch,
  observeUnknown,
  writeBackGuard,
} from "./client-outcome.js";
import type { CSharpContext } from "./context.js";
import { doc } from "./docs.js";
import { binaryBody, formParts, requestShape, type RequestShape } from "./http-request-codec.js";
import { essenceOf, isJsonMediaType, lines, name, pascal, quote } from "./naming.js";
import { familyName, opName } from "./outcome-codecs.js";
import { requireValue } from "./result-helpers.js";

/** Content type assignment of the request body
 * @param mediaType - Declared request media type
 * @returns Statement over `request`
 */
function contentType(mediaType: string): string {
  return `request.Content.Headers.ContentType = global::System.Net.Http.Headers.MediaTypeHeaderValue.Parse(${quote(mediaType)});`;
}

/** Placement of one parameter that travels outside the body
 * @param index - Operation-specific projection position
 * @param parameter - Placement
 * @param refusal - Return statement that reports a parameter text without an HTTP wire form
 * @returns Statements that place the parameter text
 */
function parameterStatement(parameter: HttpParameter, index: number, refusal: string): string {
  const text = `text${index}`;
  const place = {
    path: `if (!HttpWire.PathSegment(${text}, out var segment${index})) ${refusal} path = path.Replace(${quote("{" + parameter.wireName + "}")}, segment${index}, global::System.StringComparison.Ordinal);`,
    query: `query.Add(${quote(parameter.wireName + "=")} + global::System.Uri.EscapeDataString(${text}));`,
    header: `if (!HttpWire.HeaderText(${text})) ${refusal} if (!request.Headers.TryAddWithoutValidation(${quote(parameter.wireName)}, ${text})) throw new global::System.InvalidOperationException("Invalid request header mapping");`,
  }[parameter.location];
  return lines(`if (projection.Parameter${index} is string ${text}) {`, place, "}");
}

/** Body of a request whose single parameter is raw bytes
 * @param c - Target context
 * @param operation - Operation
 * @param input - Operation input object
 * @returns Statements that assign the content
 */
function binaryContent(c: CSharpContext, operation: Operation, input: ObjectType): string {
  const field = binaryBody(c, operation)!;
  const property = `input.${c.property(input.id, field.name)}`;
  const value = field.optional ? `${property}.Value` : property;
  const node = c.node(field.type.id);
  const bytes = node.kind === "scalar" && node.role !== null ? `${value}.Value` : value;
  return lines(
    field.optional && `if (${property}.IsPresent) {`,
    `if (${c.codec(field.type.id)}.Validate(${value}).IsFailed(out _, out _)) throw new global::System.InvalidOperationException("Invalid byte body before wire output");`,
    `request.Content = new global::System.Net.Http.ReadOnlyMemoryContent(${bytes}.AsMemory());`,
    contentType(operation.http!.requestMediaType),
    field.optional && "}",
  );
}

/** Request body statements by body shape
 * @param c - Target context
 * @param operation - Operation
 * @param shape - Body shape
 * @returns Statements that assign `request.Content`, or nothing for a bodyless request
 */
function requestBody(c: CSharpContext, operation: Operation, shape: RequestShape): string {
  const http = operation.http!;
  const input = inputOf(c, operation);
  const mediaType = http.requestMediaType;
  switch (shape) {
    case "none":
      return "";
    case "binary":
      return binaryContent(c, operation, input);
    case "multipart":
      return lines(
        "if (projection.Body is string body) {",
        `if (HttpWire.FormContent(body, ${formParts(c, operation)}) is not global::System.Net.Http.HttpContent form) ${communicationReturn(operation, "request-wire-form")}`,
        "request.Content = form;",
        "}",
      );
    case "member":
    case "parameters":
      return lines(
        "if (projection.Body is string body) {",
        "request.Content = new global::System.Net.Http.StringContent(body, global::System.Text.Encoding.UTF8);",
        contentType(mediaType),
        "}",
      );
  }
}

/** Selector of one declared result before its body is read
 * @param mapping - Declared result
 * @returns Boolean expression over `status` and `response`
 */
function selector(mapping: HttpResult, file: boolean): string {
  const media =
    mapping.mediaType === undefined
      ? "response.Content.Headers.ContentType is null"
      : file
        ? `HttpWire.Within(HttpWire.Essence(response.Content.Headers.ContentType?.ToString()), ${quote(essenceOf(mapping.mediaType))})`
        : `HttpWire.Essence(response.Content.Headers.ContentType?.ToString()) == ${quote(essenceOf(mapping.mediaType))}`;
  const headers = Object.entries(mapping.headers)
    .sort(([left], [right]) => compareText(left, right))
    .map(([key, value]) => `HttpWire.Header(response, ${quote(key)}, ${quote(value)})`);
  return [`status == ${mapping.status}`, media, ...headers].join(" && ");
}

/** Body completion of the selected result
 * @param c - Target context
 * @param operation - Operation
 * @param mapping - Selected result
 * @returns Statements that return the typed result or leave the block for a bodyless mismatch
 */
function resultBody(c: CSharpContext, operation: Operation, mapping: HttpResult): string {
  const outcome = operation.outcomes.find((o) => o.name === mapping.outcome)!;
  const observe = (diagnostics: string): string => `${observeUnknown(operation, diagnostics)};`;
  if (!outcome.type)
    return `if (bytes.Length == 0) { ${decodeOutcome(operation, outcome, '""', "http", true, observe)} }`;
  const node = c.node(outcome.type.id);
  if (node.kind === "scalar" && node.scalar === "bytes" && !isJsonMediaType(mapping.mediaType))
    return binaryOutcome(c, operation, outcome);
  return lines(
    `if (!HttpWire.Utf8(bytes, out var bodyText)) { ${mismatch(operation, "gateway-body-mismatch", "Invalid response UTF-8")} }`,
    decodeOutcome(operation, outcome, "bodyText", "http", true, observe),
  );
}

/** Streamed file completion that hands the unread body to the caller
 *
 * The caller owns the returned stream, and disposing it releases the response.
 * @param operation - Operation
 * @param outcome - Selected streamed file outcome
 * @returns Statements that return the typed result
 */
function fileOutcome(operation: Operation, outcome: Outcome): string {
  return lines(
    "var contents = await HttpWire.Contents(response, cancellationToken).ConfigureAwait(false);",
    `if (contents is null) ${communicationReturn(operation, "http-communication")}`,
    `var completed = ${familyName(operation, outcome)}.${name(pascal(outcome.name))}.Create(new ContractRuntime::StreamedFile(response.Content.Headers.ContentType!.ToString(), HttpWire.FileName(response), contents));`,
    `if (completed.IsFailed(out _, out var accepted)) throw new global::System.InvalidOperationException("Invalid generated outcome completion");`,
    "handedOver = true;",
    outcome.rejection
      ? `return global::TypeModeling.Domain.Result.Failed<${opName(operation, "Failure")}>(new ${opName(operation, "Failure")}.Declared(accepted.Value));`
      : `return global::TypeModeling.Domain.Result.Succeeded<${opName(operation, "Success")}>(accepted.Value);`,
  );
}

/** Result selection by status, media type and selector headers, then body decoding
 * @param c - Target context
 * @param operation - Operation
 * @returns One guarded block per declared result
 */
function resultBlocks(c: CSharpContext, operation: Operation): string {
  return lines(
    ...operation.http!.results.map((mapping) => {
      const outcome = operation.outcomes.find((o) => o.name === mapping.outcome)!;
      return outcome.file
        ? lines(`if (${selector(mapping, true)}) {`, fileOutcome(operation, outcome), "}")
        : lines(
            `if (${selector(mapping, false)}) {`,
            "var bytes = await HttpWire.Bytes(response, cancellationToken).ConfigureAwait(false);",
            `if (bytes is null) ${communicationReturn(operation, "http-communication")}`,
            "cancellationToken.ThrowIfCancellationRequested();",
            resultBody(c, operation, mapping),
            "}",
          );
    }),
  );
}

/** Exchange whose response the method owns until a streamed file hands it over
 *
 * Only a failure to obtain the response or read its body is a communication failure; an exception of a later step, such as the host recorder, stays a defect.
 * @param c - Target context
 * @param operation - Operation
 * @returns Statements that send the request, select a result and dispose the response unless handed over
 */
function exchange(c: CSharpContext, operation: Operation): string {
  const failure = opName(operation, "Failure");
  const send =
    "await HttpWire.Send(requirements.Http, request, cancellationToken).ConfigureAwait(false);";
  const unanswered = `if (response is null) ${communicationReturn(operation, "http-communication")}`;
  const select = lines(
    "int status = (int)response.StatusCode;",
    "bool gateway = status is 502 or 503 or 504;",
    resultBlocks(c, operation),
    `if (gateway) return global::TypeModeling.Domain.Result.Failed<${failure}>(new ${failure}.Communication(new("gateway-selector-mismatch")));`,
    `throw new global::System.InvalidOperationException("Undeclared HTTP response selector");`,
  );
  if (!operation.outcomes.some((outcome) => outcome.file))
    return lines(`using var response = ${send}`, unanswered, select);
  return lines(
    `var response = ${send}`,
    unanswered,
    "bool handedOver = false;",
    "try {",
    select,
    "} finally { if (!handedOver) response.Dispose(); }",
  );
}

/** Client result-to-effect flattening
 * @param operation - Operation
 * @returns Bind callback
 */
export function flatten(operation: Operation): string {
  const success = opName(operation, "Success");
  return `.Bind(result => result.IsFailed(out var failed, out var succeeded) ? fx.Fail<${success}>(failed.Failure) : fx.Succeed(succeeded))`;
}

/** Request construction before the exchange
 * @param c - Target context
 * @param operation - Operation
 * @param shape - Body shape
 * @returns Statements that fill `request`
 */
function requestStatements(c: CSharpContext, operation: Operation, shape: RequestShape): string {
  const http = operation.http!;
  const refusal = communicationReturn(operation, "request-wire-form");
  return lines(
    writeBackGuard(c, operation),
    requireValue(`${opName(operation, "HttpRequestCodec")}.Project(input)`, "projection"),
    `string path = ${quote(http.path)}; var query = new global::System.Collections.Generic.List<string>();`,
    `using var request = new global::System.Net.Http.HttpRequestMessage(); request.Method = new global::System.Net.Http.HttpMethod(${quote(http.method)});`,
    ...http.parameters.map((parameter, index) => parameterStatement(parameter, index, refusal)),
    `var target = new global::System.Uri(requirements.ServiceOrigin, path + (query.Count == 0 ? "" : "?" + string.Join("&", query)));`,
    `if (!HttpWire.SameOrigin(requirements.ServiceOrigin, target)) ${refusal}`,
    "request.RequestUri = target;",
    "request.Options.Set(DeadlineOption, deadline);",
    requestBody(c, operation, shape),
  );
}

/** HTTP native request and selected-result acceptance
 * @param c - Target context
 * @param operation - Operation
 * @returns Consumer method
 */
export function renderHttpClient(c: CSharpContext, operation: Operation): string {
  const success = opName(operation, "Success");
  const failure = opName(operation, "Failure");
  const result = `global::TypeModeling.Domain.Result<${success}, ${failure}>`;
  return lines(
    doc("Native HTTP operation effect", ["input"], "Selected success or typed failure", {
      throws: [
        [
          "global::System.InvalidOperationException",
          "A request or response that breaks the contract",
        ],
      ],
    }),
    `public static global::EffectSystem.Domain.Effect<IClientRequirements, ${failure}, ${success}> ${name(pascal(operation.name) + "Http")}(${c.type(operation.input)} input) {`,
    `var fx = new global::EffectSystem.Domain.EffectContext<IClientRequirements, ${failure}>();`,
    `return fx.Try<${result}>(async (requirements, deadline, cancellationToken) => {`,
    requestStatements(c, operation, requestShape(c, operation)),
    "cancellationToken.ThrowIfCancellationRequested();",
    exchange(c, operation),
    `}, exception => throw exception)${flatten(operation)};`,
    "}",
  );
}
