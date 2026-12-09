import assert from "node:assert/strict";
import { AsyncResult } from "ts-results-es";
import type * as C from "./contract.js";
import type { Check } from "./check.js";
import type { Values } from "./consumer-fixture.js";
import { deferEffect } from "./effect.js";
import { handlers, provider, readRequestBody, type Environment } from "./host.js";
import { createProvider, type Handlers } from "./provider.js";

/** Host-chosen abort reasons, including a value that the platform also raises for network failures */
const reasons = [
  new DOMException("host termination", "AbortError"),
  new TypeError("host termination"),
] as const;

/** One entrypoint of a provider, run with a host signal */
type Entrypoint = readonly [name: string, run: (signal: AbortSignal) => Promise<unknown>];

/**
 * Provider whose handler never answers and ends only through the signal it receives
 * @returns Provider and the moment the handler started
 */
function holding(): { readonly provider: typeof provider; readonly reached: Promise<void> } {
  let reach: () => void = () => {};
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const adapter: Handlers<Environment> = {
    ...handlers,
    submit: () =>
      deferEffect((_env: Environment, signal: AbortSignal) => {
        reach();
        return new AsyncResult<C.SubmitSuccess, C.SubmitRejection>(
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
        );
      }),
  };
  return { provider: createProvider(adapter, readRequestBody), reached };
}

/**
 * Cancellation guarantees of the generated provider over its direct, IPC and HTTP entrypoints
 * @param fixture - Accepted values and their wire form
 * @param env - Adapter observations
 * @returns Named checks calling the generated provider in-process
 */
export function providerCancellationChecks(fixture: Values, env: Environment): readonly Check[] {
  const wireInput = JSON.stringify({ input: fixture.wire });
  const headers = { "content-type": "application/json" };
  const entrypoints = (target: typeof provider): readonly Entrypoint[] => [
    ["direct", async (signal) => await target.submit(fixture.input)(env, signal, Infinity).promise],
    [
      "ipc",
      async (signal) => await target.handleIpc("submit", wireInput)(env, signal, Infinity).promise,
    ],
    [
      "http",
      async (signal) =>
        await target.handleHttp(
          new Request("http://localhost/submit", { method: "POST", headers, body: wireInput }),
        )(env, signal, Infinity).promise,
    ],
  ];
  return [
    [
      "provider-cancellation-before-start-rejects-with-the-reason-without-the-handler",
      async () => {
        for (const reason of reasons) {
          const controller = new AbortController();
          controller.abort(reason);
          const before = env.limits.length;
          for (const [name, run] of entrypoints(provider))
            await assert.rejects(
              () => run(controller.signal),
              (error) => error === reason,
              name,
            );
          assert.equal(env.limits.length, before);
        }
      },
    ],
    [
      "provider-cancellation-while-the-handler-runs-rejects-with-the-reason",
      async () => {
        for (const reason of reasons) {
          for (const index of [0, 1, 2]) {
            const held = holding();
            const [name, run] = entrypoints(held.provider)[index]!;
            const controller = new AbortController();
            const observed = assert.rejects(
              () => run(controller.signal),
              (error) => error === reason,
              name,
            );
            await held.reached;
            controller.abort(reason);
            await observed;
          }
        }
      },
    ],
    [
      "provider-request-body-cancellation-rejects-with-the-reason-and-not-a-communication-failure",
      async () => {
        for (const reason of reasons) {
          const controller = new AbortController();
          const stalled = new ReadableStream<Uint8Array>({
            start(stream) {
              controller.signal.addEventListener(
                "abort",
                () => stream.error(controller.signal.reason),
                { once: true },
              );
            },
          });
          const request = new Request("http://localhost/submit", {
            method: "POST",
            headers,
            body: stalled,
            duplex: "half",
          } as RequestInit);
          const before = env.limits.length;
          let reach: () => void = () => {};
          const reading = new Promise<void>((resolve) => {
            reach = resolve;
          });
          const observedProvider = createProvider(handlers, (incoming, context) => {
            const pending = readRequestBody(incoming, context);
            reach();
            return pending;
          });
          const observed = assert.rejects(
            async () =>
              await observedProvider.handleHttp(request)(env, controller.signal, Infinity).promise,
            (error) => error === reason,
          );
          try {
            await Promise.race([
              reading,
              observed.then(() => {
                throw new Error("Provider settled before reading the request body");
              }),
            ]);
            controller.abort(reason);
            await observed;
          } finally {
            controller.abort(reason);
            await observed;
          }
          assert.equal(env.limits.length, before);
        }
      },
    ],
  ];
}
