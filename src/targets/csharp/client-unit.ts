import { renderHttpClient } from "./client-http.js";
import { renderIpcClient } from "./client-ipc.js";
import type { CSharpContext } from "./context.js";
import { doc } from "./docs.js";
import { httpFormClientSupport } from "./http-form-support.js";
import { httpClientSupport, httpCommon } from "./http-support.js";
import { renderHttpTransport } from "./http-transport.js";
import { lines } from "./naming.js";

/** Client-life record of the operations whose accepted results carried unknown members */
const unknownMembers = lines(
  doc(
    "Record of the unknown members that accepted results carried and the client ignored, kept for one client life so that a write-back rebuilt from such a result is not sent",
  ),
  "public sealed class UnknownMembers {",
  doc("Operations whose accepted results carried unknown members"),
  "private readonly global::System.Collections.Concurrent.ConcurrentDictionary<string, bool> _received = new(global::System.StringComparer.Ordinal);",
  doc("Host recorder of the ignored members"),
  "private readonly global::System.Action<string, global::System.Collections.Immutable.ImmutableArray<ContractRuntime::UnknownProperty>>? _recorder;",
  doc("Record without a host recorder"),
  "public UnknownMembers() { }",
  doc("Record that passes every observation on to the host", [
    [
      "recorder",
      "Host recorder called with the operation name and the locations and names of the ignored members, without their values",
    ],
  ]),
  "public UnknownMembers(global::System.Action<string, global::System.Collections.Immutable.ImmutableArray<ContractRuntime::UnknownProperty>> recorder) { _recorder = recorder; }",
  doc("Observation of one accepted payload", [
    ["operation", "Operation whose result carried the payload"],
    ["diagnostics", "Unknown members of the payload"],
  ]),
  "internal void Observe(string operation, global::System.Collections.Immutable.ImmutableArray<ContractRuntime::UnknownProperty> diagnostics) {",
  "if (diagnostics.IsEmpty) return;",
  "_received[operation] = true;",
  "_recorder?.Invoke(operation, diagnostics);",
  "}",
  doc(
    "Whether a result of any named operation carried unknown members",
    [["operations", "Read operations a write-back is rebuilt from"]],
    "Whether the write-back would drop members this client does not know",
  ),
  "internal bool Received(params string[] operations) => global::System.Array.Exists(operations, _received.ContainsKey);",
  "}",
);

/** Injected native HTTP and IPC client
 * @param c - Target context
 * @returns Client unit declarations
 */
export function renderClient(c: CSharpContext): string {
  return lines(
    renderHttpTransport(),
    clientRequirements,
    unknownMembers,
    httpCommon,
    httpClientSupport,
    c.model.operations.some((operation) => operation.http?.body.kind === "multipart") &&
      httpFormClientSupport,
    doc("Generated consumer operations that never apply provider defaults"),
    "public static class ContractClient {",
    doc("Caller-visible native request deadline metadata", [], undefined, {
      value: "Option key that carries the host deadline on each request",
    }),
    `public static readonly global::System.Net.Http.HttpRequestOptionsKey<global::EffectSystem.Domain.Deadline> DeadlineOption = new("ContractDeadline");`,
    ...c.model.operations.flatMap((operation) => [
      operation.http ? renderHttpClient(c, operation) : "",
      operation.ipc ? renderIpcClient(c, operation) : "",
    ]),
    "}",
  );
}

/** IPC transport and the client's injected communication requirements */
const clientRequirements = lines(
  doc("Caller-owned IPC communication effect"),
  "public interface IIpcTransport {",
  doc(
    "Native cancellable command invocation",
    [
      "command",
      "parameters",
      "deadline",
      ["cancellationToken", "Runtime-owned cancellation notification"],
    ],
    "Resolved JSON envelope or expected communication failure",
  ),
  "global::System.Threading.Tasks.ValueTask<global::TypeModeling.Domain.Result<string, ContractRuntime::CommunicationFailure>> Invoke(string command, string parameters, global::EffectSystem.Domain.Deadline deadline, global::System.Threading.CancellationToken cancellationToken);",
  "}",
  doc("Injected client communication requirements"),
  "public interface IClientRequirements : global::EffectSystem.Domain.IEffectRequirements {",
  doc("Caller-owned native HTTP transport", [], undefined, {
    value: "Configured connection and authentication ownership that follows no redirect",
  }),
  "IHttpTransport Http { get; }",
  doc("Caller-owned service origin", [], undefined, { value: "Absolute HTTP service origin" }),
  "global::System.Uri ServiceOrigin { get; }",
  doc("Caller-owned IPC transport", [], undefined, {
    value: "Native cancellable IPC implementation",
  }),
  "IIpcTransport Ipc { get; }",
  doc("Caller-owned record of ignored unknown members", [], undefined, {
    value:
      "One record per client life, shared by every operation so that write-backs see what their sources received",
  }),
  "UnknownMembers UnknownMembers { get; }",
  "}",
);
