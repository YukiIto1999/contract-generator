import type { Operation } from "../../model/contract-model.js";
import { flatten } from "./client-http.js";
import { observeUnknown, writeBackGuard } from "./client-outcome.js";
import type { CSharpContext } from "./context.js";
import { doc } from "./docs.js";
import { lines, name, pascal, quote } from "./naming.js";
import { opName } from "./outcome-codecs.js";
import { requireValue } from "./result-helpers.js";

/** IPC selected-tag consumer
 * @param c - Target context
 * @param operation - Operation
 * @returns Consumer method
 */
export function renderIpcClient(c: CSharpContext, operation: Operation): string {
  const failure = opName(operation, "Failure");
  const success = opName(operation, "Success");
  return lines(
    doc("Injected IPC operation effect", ["input"], "Selected success or typed failure", {
      throws: [
        [
          "global::System.InvalidOperationException",
          "A response envelope that breaks the contract",
        ],
      ],
    }),
    `public static global::EffectSystem.Domain.Effect<IClientRequirements, ${failure}, ${success}> ${name(pascal(operation.name) + "Ipc")}(${c.type(operation.input)} input) {`,
    `var fx = new global::EffectSystem.Domain.EffectContext<IClientRequirements, ${failure}>();`,
    `return fx.Try<global::TypeModeling.Domain.Result<${success}, ${failure}>>(async (requirements, deadline, cancellationToken) => {`,
    writeBackGuard(c, operation),
    requireValue(`${c.codec(operation.input)}.Encode(input, "ipc")`, "parameters"),
    `var sent = await requirements.Ipc.Invoke(${quote(operation.ipc!.command)}, parameters, deadline, cancellationToken).ConfigureAwait(false);`,
    "cancellationToken.ThrowIfCancellationRequested();",
    `if (sent.IsFailed(out var failed, out var json)) return global::TypeModeling.Domain.Result.Failed<${failure}>(new ${failure}.Communication(failed.Failure));`,
    `return ${opName(operation, "OutcomeCodecs")}.DecodeIpcEnvelope(json, diagnostics => ${observeUnknown(operation, "diagnostics")});`,
    `}, exception => throw exception)${flatten(operation)};`,
    "}",
  );
}
