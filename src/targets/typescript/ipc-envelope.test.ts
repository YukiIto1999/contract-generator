import { AsyncResult, Ok, type Result } from "ts-results-es";
import { expect, test } from "vite-plus/test";
import { loadGenerated } from "./load-generated.js";
import { member, objectType, origin, outcome, scalarType } from "./model-builders.js";

/** Generated IPC client of the fetch operation */
interface Client {
  fetch(
    input: unknown,
  ): (env: undefined, signal: AbortSignal, deadlineAt: number) => AsyncResult<unknown, unknown>;
}
/** Generated codec of the fetch operation's input */
interface InputCodec {
  create(value: unknown): Result<{ readonly value: unknown }, unknown>;
}

const text = scalarType("Text", "string");
const box = objectType("Box", [member("v", text)]);
const input = objectType("FetchInput", []);
/** Contract whose JSON depth limit of 3 admits a Box payload carrying an unknown member two arrays deep */
const generated = loadGenerated({
  namespace: "T",
  name: "T",
  types: [text, box, input],
  operations: [
    {
      id: "T.fetch",
      name: "fetch",
      description: "",
      input: input.id,
      outcomes: [outcome("ok", box)],
      ipc: { command: "fetch", results: [{ outcome: "ok", tag: "ok", origin }], origin },
      origin,
    },
  ],
  maxJsonDepth: 3,
});

/**
 * IPC call that receives a fixed response
 * @param response - Complete JSON response of the transport
 * @returns Settled operation result
 */
function call(response: string): Promise<Result<unknown, unknown>> {
  // The loaded modules expose untyped exports; the shapes are those the generator declares for this contract
  const createIpcClient = generated.client["createIpcClient"] as (options: unknown) => Client;
  const inputCodec = generated.contract["FetchInput"] as InputCodec;
  const client = createIpcClient({
    transport: { request: () => new AsyncResult(Promise.resolve(Ok(response))) },
  });
  const value = inputCodec.create({}).unwrap().value;
  return client.fetch(value)(undefined, new AbortController().signal, Infinity).promise;
}

test("an IPC response whose payload nests exactly to the depth limit is accepted (G28)", async () => {
  const result = await call('{"tag":"ok","body":{"v":"x","u":[[]]}}');
  expect(result.isOk()).toBe(true);
});

test("an IPC response whose payload nests one level past the depth limit is a defect with maxDepth at the root (G28)", async () => {
  await expect(call('{"tag":"ok","body":{"v":"x","u":[[[]]]}}')).rejects.toMatchObject({
    name: "ContractDefect",
    violations: [{ path: "", rule: "maxDepth" }],
  });
});
