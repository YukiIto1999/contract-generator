import { Err, type AsyncResult } from "ts-results-es";
import { expect, test } from "vite-plus/test";
import { loadGenerated, type LoadedContract } from "./load-generated.js";
import { httpSampleModel } from "./model-builders.js";

/** Host cancellation and deadline of one exchange */
interface ExchangeContext {
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}

/** Bundled Fetch transport over a stubbed platform fetch */
interface FetchTransport {
  request(request: Request, context: ExchangeContext): AsyncResult<Response, unknown>;
  readBody(response: Response, context: ExchangeContext): AsyncResult<Uint8Array, unknown>;
}

/** Executed generated modules shared by every test of this file */
let loaded: LoadedContract | undefined;

/**
 * Bundled Fetch transport over a stubbed platform fetch
 * @param fetcher - Stubbed platform fetch
 * @returns Generated transport
 */
function fetchTransport(fetcher: unknown): FetchTransport {
  loaded ??= loadGenerated(httpSampleModel());
  const create = loaded.client["createFetchTransport"] as (fetcher: unknown) => FetchTransport;
  return create(fetcher);
}

/**
 * Response whose body read rejects, as a platform does when the transfer ends abnormally
 * @param error - Rejection of the body read
 * @returns Response with that body failure
 */
function failingBody(error: unknown): Response {
  return {
    arrayBuffer: async () => {
      throw error;
    },
  } as unknown as Response;
}

/**
 * Exchange context of a live or aborted host signal
 * @param reason - Abort reason, absent for a signal that is not aborted
 * @returns Context carrying the signal
 */
function contextAborted(...reason: readonly [] | readonly [unknown]): ExchangeContext {
  const controller = new AbortController();
  if (reason.length > 0) controller.abort(reason[0]);
  return { signal: controller.signal, deadlineAt: 1 };
}

/** Abort reasons that a host may choose, including values that the platform raises for network failures */
const abortReasons: readonly (readonly [string, unknown])[] = [
  ["an AbortError", new DOMException("host stop", "AbortError")],
  ["a TimeoutError", new DOMException("host deadline", "TimeoutError")],
  ["a TypeError", new TypeError("host stop")],
  ["a plain Error", new Error("host stop")],
  ["a string", "host stop"],
];

test.each(abortReasons)(
  "a call aborted before the exchange rejects with the reason, which is %s, and is not a communication failure",
  async (_name, reason) => {
    const transport = fetchTransport(async (_request: Request, init: RequestInit) => {
      init.signal?.throwIfAborted();
      return Err("unreachable");
    });
    await expect(
      transport.request(new Request("http://localhost/"), contextAborted(reason)),
    ).rejects.toBe(reason);
  },
);

test.each(abortReasons)(
  "a call aborted while the exchange is in flight rejects with the reason, which is %s, and is not a communication failure",
  async (_name, reason) => {
    const controller = new AbortController();
    const transport = fetchTransport(
      (_request: Request, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
        }),
    );
    const pending = transport.request(new Request("http://localhost/"), {
      signal: controller.signal,
      deadlineAt: 1,
    });
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  },
);

test.each(abortReasons)(
  "a call aborted while the body is read rejects with the reason, which is %s, and is not a communication failure",
  async (_name, reason) => {
    const transport = fetchTransport(undefined);
    await expect(transport.readBody(failingBody(reason), contextAborted(reason))).rejects.toBe(
      reason,
    );
  },
);

test("a network failure that the platform reports once the host signal is aborted ends as the host cancellation", async () => {
  const reason = new DOMException("host stop", "AbortError");
  const context = contextAborted(reason);
  const failed = new TypeError("fetch failed");
  const transport = fetchTransport(async () => {
    throw failed;
  });
  await expect(transport.request(new Request("http://localhost/"), context)).rejects.toBe(reason);
  await expect(transport.readBody(failingBody(failed), context)).rejects.toBe(reason);
});

test("a defect stays a defect when the host signal is aborted at the same time", async () => {
  const context = contextAborted(new DOMException("host stop", "AbortError"));
  const defect = new Error("host defect");
  const transport = fetchTransport(async () => {
    throw defect;
  });
  await expect(transport.request(new Request("http://localhost/"), context)).rejects.toBe(defect);
  await expect(transport.readBody(failingBody(defect), context)).rejects.toBe(defect);
});

test("an ordinary TypeError of an exchange that the host did not cancel is a communication failure", async () => {
  const context = contextAborted();
  const transport = fetchTransport(async () => {
    throw new TypeError("fetch failed");
  });
  const refused = await transport.request(new Request("http://localhost/"), context);
  expect(refused.isErr() && refused.error).toMatchObject({ kind: "communication" });
  const truncated = await transport.readBody(failingBody(new TypeError("terminated")), context);
  expect(truncated.isErr() && truncated.error).toMatchObject({ kind: "communication" });
});
