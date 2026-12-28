import type { Operation, Outcome } from "../../model/contract-model.js";
import type { CSharpContext } from "./context.js";
import { doc } from "./docs.js";
import { renderHttpRequestCodec } from "./http-request-codec.js";
import { lines, name, pascal } from "./naming.js";
import { opName, renderOutcomeCodecs } from "./outcome-codecs.js";
import { payloadIdentity } from "./payload-identity.js";

/** Closed variant of one outcome
 * @param c - Target context
 * @param operation - Operation
 * @param outcome - Outcome
 * @param family - Escaped family identifier
 * @returns Nested record declaration
 */
function outcomeVariant(
  c: CSharpContext,
  operation: Operation,
  outcome: Outcome,
  family: string,
): string {
  const variant = name(pascal(outcome.name));
  const payload = outcome.type
    ? c.use(outcome.type)
    : outcome.file
      ? "ContractRuntime::StreamedFile"
      : undefined;
  const parameters = payload === undefined ? [] : [["value", "Candidate payload"] as const];
  const argument = payload === undefined ? "" : `${payload} value`;
  const supplied = payload === undefined ? "" : "value";
  const validate =
    outcome.type === undefined
      ? ""
      : lines(
          `var checkedValue = ${opName(operation, "OutcomeCodecs")}.Validate${outcome.name}(value);`,
          `if (checkedValue.IsFailed(out var failed, out _)) return failed;`,
        );
  return lines(
    doc(outcome.description || `Canonical ${outcome.name} result`),
    `public sealed record ${variant} : ${family} {`,
    payload !== undefined &&
      doc("Immutable outcome payload", [], undefined, { value: "Validated contract payload" }),
    payload !== undefined && `public ${payload} Value { get; }`,
    doc("Validated outcome completion", parameters),
    `private ${variant}(${argument}) { ${payload === undefined ? "" : "Value = value;"} }`,
    doc("Typed outcome construction", parameters, "Outcome or positioned violations"),
    `public static global::TypeModeling.Domain.Result<ContractRuntime::Accepted<${family}>, ContractRuntime::ContractFailure> Create(${argument}) {`,
    validate,
    `return global::TypeModeling.Domain.Result.Succeeded<ContractRuntime::Accepted<${family}>>(new(new ${variant}(${supplied}), global::System.Collections.Immutable.ImmutableArray<ContractRuntime::UnknownProperty>.Empty));`,
    "}",
    doc("Validated decoded outcome completion", parameters, "Completed outcome"),
    `internal static ${family} Complete(${argument}) => new ${variant}(${supplied});`,
    (outcome.type === undefined ? outcome.file : c.node(outcome.type.id).kind === "object") &&
      payloadIdentity(variant),
    "}",
  );
}

/** Closed success or rejection family
 * @param c - Target context
 * @param operation - Operation
 * @param rejection - Declared failure partition
 * @returns Closed outcome hierarchy
 */
function outcomeFamily(c: CSharpContext, operation: Operation, rejection: boolean): string {
  const family = opName(operation, rejection ? "Rejection" : "Success");
  return lines(
    doc(
      rejection
        ? `Declared rejection paths of ${operation.name}`
        : `Distinct success paths of ${operation.name}`,
    ),
    `[global::TypeModeling.Domain.Closed] public abstract record ${family} {`,
    doc("Closed outcome completion"),
    `private ${family}() { }`,
    ...operation.outcomes
      .filter((outcome) => outcome.rejection === rejection)
      .map((outcome) => outcomeVariant(c, operation, outcome, family)),
    "}",
  );
}

/** Expected failures of one operation
 * @param operation - Operation
 * @returns Closed failure hierarchy
 */
function failureFamily(operation: Operation): string {
  const failure = opName(operation, "Failure");
  return lines(
    doc(`Typed expected failures of ${operation.name}`),
    `[global::TypeModeling.Domain.Closed] public abstract record ${failure} {`,
    doc("Closed operation failure completion"),
    `private ${failure}() { }`,
    doc("Provider input rejection", [["Failure", "Positioned violations of the rejected input"]]),
    `public sealed record InvalidInput(ContractRuntime::ContractFailure Failure) : ${failure};`,
    doc("Declared operation rejection", [["Rejection", "Rejection that the operation declares"]]),
    `public sealed record Declared(${opName(operation, "Rejection")} Rejection) : ${failure};`,
    doc("Communication that could not get or finish a response", [
      ["Failure", "Host-classified communication failure"],
    ]),
    `public sealed record Communication(ContractRuntime::CommunicationFailure Failure) : ${failure};`,
    "}",
  );
}

/** Expected communication failure shared by every operation, declared in the runtime namespace */
export const communicationFailure: string = lines(
  doc("Expected communication failure that an injected transport reports"),
  "public sealed record CommunicationFailure {",
  doc("Communication failure classification", [], undefined, {
    value: "Host-owned stable reason",
  }),
  "public string Reason { get; }",
  doc("Expected communication failure construction", [["reason", "Host-owned stable reason"]]),
  "public CommunicationFailure(string reason) { Reason = reason; }",
  "}",
);

/** Runtime file whose contents a provider streams as a whole HTTP response body, emitted only when an outcome is a StreamedFile */
export const streamedFile: string = lines(
  doc(
    "Binary file streamed as the whole HTTP response body: the Content-Type is ContentType, a FileName becomes the attachment filename of Content-Disposition, and the body is Contents",
  ),
  "public sealed class StreamedFile {",
  doc("Media type of the contents, within the media range the result declares", [], undefined, {
    value: "Content-Type value",
  }),
  "public string ContentType { get; }",
  doc("Attachment filename, or null without Content-Disposition", [], undefined, {
    value: "Filename",
  }),
  "public string? FileName { get; }",
  doc("Contents read once from the current position to the end", [], undefined, {
    value: "Readable stream owned by the receiver",
  }),
  "public global::System.IO.Stream Contents { get; }",
  doc("Streamed file construction", [
    ["contentType", "Media type of the contents"],
    ["fileName", "Attachment filename, or null"],
    ["contents", "Readable stream whose ownership passes to the receiver"],
  ]),
  "public StreamedFile(string contentType, string? fileName, global::System.IO.Stream contents) { ContentType = contentType; FileName = fileName; Contents = contents; }",
  "}",
);

/** Pure public operation result contracts
 * @param c - Target context
 * @returns Closed outcomes, failures and binding codecs
 */
export function renderOperationTypes(c: CSharpContext): string {
  return lines(
    ...c.model.operations.map((operation) =>
      lines(
        outcomeFamily(c, operation, false),
        outcomeFamily(c, operation, true),
        failureFamily(operation),
        renderOutcomeCodecs(c, operation),
        renderHttpRequestCodec(c, operation),
      ),
    ),
  );
}
