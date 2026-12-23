import type { Operation, Outcome } from "../../model/contract-model.js";
import { decodeOutcome } from "./client-outcome.js";
import { useCheck, type UseCheck } from "./checks.js";
import type { CSharpContext } from "./context.js";
import { doc } from "./docs.js";
import { lines, name, pascal, quote } from "./naming.js";
import { readUse } from "./use-codec.js";

/** Identifier of an operation-scoped declaration
 * @param operation - Operation
 * @param suffix - Declaration role
 * @returns Escaped C# identifier
 */
export function opName(operation: Operation, suffix: string): string {
  return name(pascal(operation.name) + suffix);
}

/** Closed outcome family that holds an outcome
 * @param operation - Operation
 * @param outcome - Outcome
 * @returns Escaped family identifier
 */
export function familyName(operation: Operation, outcome: Outcome): string {
  return opName(operation, outcome.rejection ? "Rejection" : "Success");
}

/** Use-site check shared by every path that completes an outcome payload
 * @param c - Target context
 * @param outcome - Outcome that carries a payload
 * @returns Shared check of the payload position
 */
export function payloadCheck(c: CSharpContext, outcome: Outcome): UseCheck {
  return useCheck(c, `Check${outcome.name}`, outcome.type!, `the ${outcome.name} payload`);
}

/** Payload acceptance of one outcome
 * @param c - Target context
 * @param outcome - Outcome that carries a payload
 * @returns Decoder and validator members
 */
function acceptMembers(c: CSharpContext, outcome: Outcome): string {
  const use = outcome.type!;
  const t = c.use(use);
  const check = payloadCheck(c, outcome);
  const verify = check.call("value", "path", true);
  return lines(
    check.declaration,
    doc(
      "Outcome payload acceptance",
      ["json", "binding"],
      "Accepted payload or positioned violations",
    ),
    `public static global::TypeModeling.Domain.Result<ContractRuntime::Accepted<${t}>, ContractRuntime::ContractFailure> Decode${outcome.name}(string json, string binding = "http") {`,
    `return ContractRuntime::Wire.Decode<${t}>(json, (element, c, path, binding, encoding) => {`,
    "int beforeRead = c.ViolationCount;",
    `var value = ${readUse(c, use, "element", "path")};`,
    verify && `if (c.ViolationCount == beforeRead) { ${verify} }`,
    "return value;",
    "}, binding);",
    "}",
    doc("Pure outcome payload guard", ["value"], "Accepted payload or positioned violations"),
    `public static global::TypeModeling.Domain.Result<ContractRuntime::Accepted<${t}>, ContractRuntime::ContractFailure> Validate${outcome.name}(${t} value) { var c = new ContractRuntime::ReadContext(); ${check.call("value", '""', false)} return c.Finish(value); }`,
  );
}

/** Completion and output of one outcome
 * @param c - Target context
 * @param operation - Operation
 * @param outcome - Outcome that carries a payload
 * @returns Result completion and encoder members
 */
function outputMembers(c: CSharpContext, operation: Operation, outcome: Outcome): string {
  const use = outcome.type!;
  const t = c.use(use);
  const family = familyName(operation, outcome);
  return lines(
    doc(
      "Decoded result completion without public reconstruction",
      ["json", "binding"],
      "Completed outcome or positioned violations",
    ),
    `public static global::TypeModeling.Domain.Result<ContractRuntime::Accepted<${family}>, ContractRuntime::ContractFailure> Decode${outcome.name}Result(string json, string binding = "http") {`,
    `var decoded = Decode${outcome.name}(json, binding);`,
    `if (decoded.IsFailed(out var failed, out var accepted)) return failed;`,
    `return global::TypeModeling.Domain.Result.Succeeded<ContractRuntime::Accepted<${family}>>(new(${family}.${name(pascal(outcome.name))}.Complete(accepted.Value), accepted.Diagnostics));`,
    "}",
    doc("Outcome payload output guard", ["value", "binding"], "JSON text or positioned violations"),
    `public static global::TypeModeling.Domain.Result<string, ContractRuntime::ContractFailure> Encode${outcome.name}(${t} value, string binding = "http") {`,
    use.nullable &&
      `if (value is null) return global::TypeModeling.Domain.Result.Succeeded("null");`,
    `var checkedValue = Validate${outcome.name}(value);`,
    `if (checkedValue.IsFailed(out var failed, out _)) return failed;`,
    `return global::TypeModeling.Domain.Result.Succeeded(ContractRuntime::Wire.Encode<${t}>(value, (writer, value, binding, encoding) => { ${c.codec(use.id)}.Write(writer, ${c.unwrap(use, "value")}, binding, ${c.encoding(use)}); }, binding));`,
    "}",
  );
}

/** Typed IPC envelope encoders, one overload per mapped result
 * @param operation - Operation with IPC bindings
 * @param ipc - The operation's IPC bindings
 * @returns Envelope encoder overloads
 */
function ipcEncoders(operation: Operation, ipc: NonNullable<Operation["ipc"]>): string {
  return lines(
    ...ipc.results.map((mapping) => {
      const outcome = operation.outcomes.find((o) => o.name === mapping.outcome)!;
      return lines(
        doc(
          "Validated typed IPC response envelope output",
          ["value"],
          "Envelope JSON or positioned violations",
        ),
        `public static global::TypeModeling.Domain.Result<string, ContractRuntime::ContractFailure> EncodeIpcEnvelope(${familyName(operation, outcome)}.${name(pascal(outcome.name))} value) {`,
        outcome.type && `var encoded = Encode${outcome.name}(value.Value, "ipc");`,
        outcome.type && "if (encoded.IsFailed(out var failed, out var body)) return failed;",
        "return global::TypeModeling.Domain.Result.Succeeded(ContractRuntime::Wire.Encode(value, (writer, value, binding, encoding) => {",
        `writer.WriteStartObject(); writer.WriteString("tag", ${quote(mapping.tag)});`,
        outcome.type &&
          'writer.WritePropertyName("body"); writer.WriteRawValue(body, skipInputValidation: true);',
        'writer.WriteEndObject(); }, "ipc"));',
        "}",
      );
    }),
  );
}

/** Operation-specific IPC envelope boundaries owned by the types assembly
 * @param operation - Operation with IPC bindings
 * @returns Typed envelope decoder and outcome encoder overloads
 */
function ipcMembers(operation: Operation): string {
  if (!operation.ipc) return "";
  return lines(
    doc(
      "Strict IPC response envelope acceptance",
      ["json", ["observe", "Record of the unknown members an accepted payload carried"]],
      "Selected typed operation result",
      {
        throws: [
          [
            "global::System.InvalidOperationException",
            "An envelope that breaks the operation contract",
          ],
        ],
      },
    ),
    `public static global::TypeModeling.Domain.Result<${opName(operation, "Success")}, ${opName(operation, "Failure")}> DecodeIpcEnvelope(string json, global::System.Action<global::System.Collections.Immutable.ImmutableArray<ContractRuntime::UnknownProperty>> observe) {`,
    "try {",
    "using var document = ContractRuntime::Wire.Parse(json, ContractRuntime::Wire.NestedDepthLimit);",
    "var root = document.RootElement;",
    `if (root.ValueKind != global::System.Text.Json.JsonValueKind.Object || !root.TryGetProperty("tag", out var tag) || tag.ValueKind != global::System.Text.Json.JsonValueKind.String) throw new global::System.InvalidOperationException("Invalid IPC response envelope");`,
    "switch (tag.GetString()) {",
    ...operation.ipc.results.map((mapping) => {
      const outcome = operation.outcomes.find((o) => o.name === mapping.outcome)!;
      return lines(
        `case ${quote(mapping.tag)}: {`,
        outcome.type
          ? `if (!root.TryGetProperty("body", out var body)) throw new global::System.InvalidOperationException("Missing IPC payload");`
          : `if (root.TryGetProperty("body", out _)) throw new global::System.InvalidOperationException("Void IPC result has a body");`,
        decodeOutcome(
          operation,
          outcome,
          "body.GetRawText()",
          "ipc",
          false,
          (diagnostics) => `observe(${diagnostics});`,
        ),
        "}",
      );
    }),
    `default: throw new global::System.InvalidOperationException("Unknown IPC result tag");`,
    "}",
    `} catch (ContractRuntime::Wire.DepthException exception) { throw new global::System.InvalidOperationException("IPC response JSON violates maxDepth at the root", exception); }`,
    `catch (global::System.Text.Json.JsonException exception) { throw new global::System.InvalidOperationException("Invalid IPC response JSON", exception); }`,
    "}",
    ipcEncoders(operation, operation.ipc),
  );
}

/** Binding-aware outcome payload codecs
 * @param c - Target context
 * @param operation - Operation
 * @returns Public payload codecs
 */
export function renderOutcomeCodecs(c: CSharpContext, operation: Operation): string {
  return lines(
    doc(`Binding-specific payload boundaries of the ${operation.name} outcomes`),
    `public static class ${opName(operation, "OutcomeCodecs")} {`,
    ipcMembers(operation),
    ...operation.outcomes
      .filter((outcome) => outcome.type)
      .map((outcome) => lines(acceptMembers(c, outcome), outputMembers(c, operation, outcome))),
    "}",
  );
}
