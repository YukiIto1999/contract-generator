import { AsyncResult, Ok } from "ts-results-es";
import { expect, test } from "vite-plus/test";
import { incrementalReader } from "./body-reader.fixture.js";
import { loadGenerated, type LoadedContract } from "./load-generated.js";
import { httpBodyLimitModel } from "./model-builders.js";

/** Callable Effect produced by the generated provider */
type Run<A> = (env: undefined, signal: AbortSignal, deadlineAt: number) => AsyncResult<A, unknown>;

/** Provider entrypoint used by the tests */
interface Provider {
  handleHttp(request: Request): Run<{ readonly value: Response }>;
}

/** What one request did on its way through the generated provider */
interface Observed {
  /** Limit handed to the host reader on each call, in call order */
  readonly limits: readonly (number | undefined)[];
  /** Body bytes the request stream produced */
  readonly produced: number;
  /** Inputs the handlers received */
  readonly handled: readonly unknown[];
  /** Response status, or the provider failure */
  readonly outcome: unknown;
}

/** Executed generated modules shared by every test of this file */
let loaded: LoadedContract | undefined;

/** Rejection of a body past the 16-byte limit */
const tooLarge = {
  kind: "invalid-input",
  violations: [{ path: "", rule: "maxBytes" }],
  diagnostics: [],
};

/** Body far past the 16-byte limit, valid JSON if it were read to the end */
const oversized = " ".repeat(4096) + "{}";

/**
 * Request body that produces one byte per read and counts what it produced
 * @param bytes - Body content
 * @param produced - Count of bytes handed out so far
 * @returns Stream that never reads ahead of its consumer
 */
function trickle(bytes: Uint8Array, produced: { count: number }): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (produced.count === bytes.length) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.subarray(produced.count, produced.count + 1));
        produced.count += 1;
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * One request through the generated provider with a reader that keeps the RequestBodyReader contract
 * @param operation - Operation route
 * @param body - Body text, null for a request without a body
 * @param headers - Request headers
 * @returns Reader calls, produced bytes, handler calls and outcome
 */
async function send(
  operation: "submit" | "annotate",
  body: string | null,
  headers: Record<string, string>,
): Promise<Observed> {
  loaded ??= loadGenerated(httpBodyLimitModel());
  const limits: (number | undefined)[] = [];
  const handled: unknown[] = [];
  const done = (input: unknown) => {
    handled.push(input);
    return (): AsyncResult<unknown, unknown> =>
      new AsyncResult(Promise.resolve(Ok({ case: "Done" })));
  };
  const create = loaded.provider["createProvider"] as (
    handlers: unknown,
    readBody: unknown,
  ) => Provider;
  const provider = create({ submit: done, annotate: done }, incrementalReader(limits));
  const produced = { count: 0 };
  const init: RequestInit & { duplex?: "half" } = { method: "POST", headers };
  if (body !== null) {
    init.body = trickle(new TextEncoder().encode(body), produced);
    init.duplex = "half";
  }
  const request = new Request(`http://localhost/${operation}`, init);
  const result = await provider.handleHttp(request)(
    undefined,
    new AbortController().signal,
    Infinity,
  );
  return {
    limits,
    produced: produced.count,
    handled,
    outcome: result.isOk() ? result.value.value.status : result.error,
  };
}

test.each([
  ["a body object", "submit", '{"note":"abcde"}'],
  ["a body that is the parameter", "annotate", '"abcdefghijklmn"'],
] as const)(
  "%s of exactly the limit is read to its end and reaches the handler",
  async (_name, operation, body) => {
    expect(new TextEncoder().encode(body).length).toBe(16);
    const observed = await send(operation, body, { "content-type": "application/json" });
    expect(observed).toMatchObject({ limits: [16], produced: 16, outcome: 200 });
    expect(observed.handled).toHaveLength(1);
  },
);

test.each([
  ["no declared length", {}],
  ["a declared length under the real one", { "content-length": "4" }],
])(
  "with %s, a longer body is read only one byte past the limit and never reaches the handler",
  async (_name, declared) => {
    for (const operation of ["submit", "annotate"] as const)
      expect(
        await send(operation, oversized, { "content-type": "application/json", ...declared }),
      ).toEqual({ limits: [16], produced: 17, handled: [], outcome: tooLarge });
  },
);

test.each([
  ["the declared media type", { "content-type": "application/json" }],
  ["another media type", { "content-type": "text/plain" }],
])(
  "a declared length past the limit is rejected before any read under %s",
  async (_name, media) => {
    const declared = { ...media, "content-length": String(oversized.length) };
    for (const operation of ["submit", "annotate"] as const)
      expect(await send(operation, oversized, declared)).toEqual({
        limits: [],
        produced: 0,
        handled: [],
        outcome: tooLarge,
      });
  },
);

test("a declared length past the limit is rejected even where an absent body would omit the parameter", async () => {
  expect(await send("annotate", null, { "content-length": "17" })).toEqual({
    limits: [],
    produced: 0,
    handled: [],
    outcome: tooLarge,
  });
});
