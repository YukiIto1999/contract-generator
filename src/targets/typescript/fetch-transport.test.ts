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

/** Host signal states that the classification of an error must not depend on */
const signalStates: readonly (readonly [string, () => ExchangeContext])[] = [
  ["a live signal", () => contextAborted()],
  ["an aborted signal", () => contextAborted(new DOMException("host stop", "AbortError"))],
];

/**
 * Rejection of an awaited call
 * @param pending - Call expected to reject
 * @returns The rejection value, unchanged
 * @throws Error when the call did not reject
 */
async function rejectionOf(pending: PromiseLike<unknown>): Promise<unknown> {
  try {
    await pending;
  } catch (error) {
    return error;
  }
  throw new Error("The call did not reject");
}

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

test.each(signalStates)(
  "a TypeError that is not the abort reason is a communication failure with %s, because native Fetch settles an abort with the reason itself",
  async (_name, context) => {
    const transport = fetchTransport(async () => {
      throw new TypeError("fetch failed");
    });
    const refused = await transport.request(new Request("http://localhost/"), context());
    expect(refused.isErr() && refused.error).toMatchObject({ kind: "communication" });
    const interrupted = failingBody(new TypeError("terminated"));
    const truncated = await transport.readBody(interrupted, context());
    expect(truncated.isErr() && truncated.error).toMatchObject({ kind: "communication" });
  },
);

test.each(abortReasons)(
  "a platform AbortError that settles a body read after the host aborted with %s rejects with the reason, as WebKit settles that read",
  async (_name, reason) => {
    const platform = new DOMException("Fetch is aborted", "AbortError");
    const transport = fetchTransport(undefined);
    await expect(transport.readBody(failingBody(platform), contextAborted(reason))).rejects.toBe(
      reason,
    );
  },
);

test("a platform AbortError while the host signal is live is a defect and not a cancellation", async () => {
  const platform = new DOMException("Fetch is aborted", "AbortError");
  const transport = fetchTransport(undefined);
  await expect(transport.readBody(failingBody(platform), contextAborted())).rejects.toBe(platform);
});

test("a TypeError that settles an exchange after the host aborted it is not mistaken for the cancellation", async () => {
  const controller = new AbortController();
  const transport = fetchTransport(
    (_request: Request, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new TypeError("fetch failed")), {
          once: true,
        });
      }),
  );
  const pending = transport.request(new Request("http://localhost/"), {
    signal: controller.signal,
    deadlineAt: 1,
  });
  controller.abort(new DOMException("host stop", "AbortError"));
  const settled = await pending;
  expect(settled.isErr() && settled.error).toMatchObject({ kind: "communication" });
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

test.each(signalStates)(
  "a fetcher that throws synchronously, which native Fetch never does, is a defect even when it throws a TypeError, with %s",
  async (_name, context) => {
    const defect = new TypeError("custom fetcher defect");
    const transport = fetchTransport(() => {
      throw defect;
    });
    await expect(transport.request(new Request("http://localhost/"), context())).rejects.toBe(
      defect,
    );
  },
);

test.each(signalStates)(
  "a response body that was read or is locked is the defect of its holder and not a communication failure, with %s",
  async (_name, context) => {
    const transport = fetchTransport(undefined);
    const consumed = new Response("done");
    await consumed.arrayBuffer();
    const locked = new Response("done");
    locked.body?.getReader();
    for (const response of [consumed, locked]) {
      const read = context();
      const refusal = await rejectionOf(response.arrayBuffer());
      const defect = await rejectionOf(transport.readBody(response, read));
      expect(defect).toBeInstanceOf(TypeError);
      expect(defect).not.toBe(read.signal.reason);
      expect((defect as TypeError).message).toBe((refusal as TypeError).message);
    }
  },
);

test.each(signalStates)(
  "a request body that was read is the defect of its holder and not a communication failure, with %s",
  async (_name, context) => {
    const used = new Request("http://localhost/", { method: "POST", body: "sent" });
    await used.arrayBuffer();
    const sent = context();
    const defect = await rejectionOf(fetchTransport(fetch).request(used, sent));
    expect(defect).toBeInstanceOf(TypeError);
    expect(defect).not.toBe(sent.signal.reason);
  },
);

test("a received response is returned unchanged", async () => {
  const received = new Response("done", { status: 201 });
  const transport = fetchTransport(async () => received);
  const sent = await transport.request(new Request("http://localhost/"), contextAborted());
  expect(sent.isOk() && sent.value).toBe(received);
});

test("a complete response body is returned unchanged", async () => {
  const transport = fetchTransport(fetch);
  const read = await transport.readBody(new Response("done"), contextAborted());
  expect(read.isOk() && new TextDecoder().decode(read.value)).toBe("done");
});

test("an absent response body produces empty bytes", async () => {
  const transport = fetchTransport(fetch);
  const empty = await transport.readBody(new Response(null, { status: 204 }), contextAborted());
  expect(empty.isOk() && empty.value.length).toBe(0);
});
