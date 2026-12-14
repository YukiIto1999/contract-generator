import type { Operation } from "../../model/contract-model.js";
import { inputOf } from "./acceptance.js";
import type { CSharpContext } from "./context.js";
import { doc } from "./docs.js";
import { lines, name, pascal } from "./naming.js";
import { opName } from "./outcome-codecs.js";
import { acceptRequest } from "./provider-request.js";
import { outcomeSwitch, renderResponseMethods } from "./provider-response.js";

/** Native HTTP request acceptance and response serialization
 * @param c - Target context
 * @param operation - Operation
 * @returns Provider method
 */
export function renderHttpProvider(c: CSharpContext, operation: Operation): string {
  const failure = opName(operation, "Failure");
  const input = c.type(inputOf(c, operation).id);
  const accepted = `global::TypeModeling.Domain.Result<ContractRuntime::Accepted<${input}>, ContractRuntime::ContractFailure>`;
  const direct = name(pascal(operation.name));
  return lines(
    doc(
      "Native HTTP acceptance and handler response dispatch",
      ["request"],
      "Native response or positioned input rejection",
      {
        throws: [
          ["global::System.InvalidOperationException", "A handler result that breaks the contract"],
        ],
      },
    ),
    `public static global::EffectSystem.Domain.Effect<IContractHandlers, ${failure}, global::System.Net.Http.HttpResponseMessage> ${name(pascal(operation.name) + "Http")}(global::System.Net.Http.HttpRequestMessage request) {`,
    `var fx = new global::EffectSystem.Domain.EffectContext<IContractHandlers, ${failure}>();`,
    `return fx.Try<${accepted}>(async (_, deadline, cancellationToken) => {`,
    acceptRequest(c, operation),
    `}, exception => exception is global::System.Net.Http.HttpRequestException or global::System.IO.IOException ? new ${failure}.Communication(new("request-communication")) : throw exception)`,
    `.Bind(decoded => decoded.IsFailed(out var failed, out var accepted) ? fx.Fail<${opName(operation, "Success")}>(new ${failure}.InvalidInput(failed.Failure)) : ${direct}(accepted.Value))`,
    `.Map(outcome => ${outcomeSwitch(operation, false, "outcome", "Http")})`,
    ".Recover(failure => failure switch {",
    `${failure}.InvalidInput invalid => fx.Fail<global::System.Net.Http.HttpResponseMessage>(invalid),`,
    `${failure}.Communication communication => fx.Fail<global::System.Net.Http.HttpResponseMessage>(communication),`,
    `${failure}.Declared declared => fx.Sync<global::System.Net.Http.HttpResponseMessage>(() => ${outcomeSwitch(operation, true, "declared.Rejection", "Http")}),`,
    "});",
    "}",
    renderResponseMethods(c, operation, "Http"),
  );
}
