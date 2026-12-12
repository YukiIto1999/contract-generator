import { AsyncResult, Ok, type Result } from "ts-results-es";
import { expect, test } from "vite-plus/test";
import { loadGenerated, type LoadedContract } from "./load-generated.js";
import { candidate, depthOf, document, recursiveModel } from "./stack-safe-model.fixture.js";

/** Rejected observations of an exercised public boundary */
interface Rejection {
  readonly violations: readonly { readonly path: string; readonly rule: string }[];
  readonly diagnostics: readonly { readonly path: string; readonly key: string }[];
}
/** Public canonical completion */
type Accepted = Result<
  { readonly value: unknown; readonly diagnostics: Rejection["diagnostics"] },
  Rejection
>;
/** Public codec surface exercised independently of private traversal */
interface Codec {
  create(value: unknown): Accepted;
  fromWire(value: unknown): Accepted;
  decode(text: string): Accepted;
  encode(value: unknown): Result<string, unknown>;
  toWire(value: unknown): Result<unknown, unknown>;
}
/** Generated effect invocation */
type Run<T> = (env: undefined, signal: AbortSignal, deadlineAt: number) => AsyncResult<T, unknown>;

/** Executed generated modules using installed production dependencies */
const generated: LoadedContract = loadGenerated(recursiveModel);

/**
 * Public generated codec lookup
 * @param name - Declaration name
 * @returns Codec of the declaration
 */
function codec(name: string): Codec {
  return generated.contract[name] as Codec;
}

/**
 * Depth beyond any recursive traversal: a one-frame recursion exhausts the default Node stack
 * near 10^4 frames, so 20,000 edges fail every recursive codec implementation.
 */
const deep = 20_000;

/** Completions by an accepting entrypoint, kept so that each test times one deep codec pass rather than the whole chain */
const completions = new Map<string, Accepted>();

/**
 * Completion of an independently assembled input, computed once per case and shared by its tests
 * @param kind - Recursive declaration shape
 * @param depth - Number of recursive edges
 * @param origin - Accepting entrypoint that completes the input
 * @returns Public result of the entrypoint
 */
function complete(
  kind: "Node" | "Nest" | "Choice",
  depth: number,
  origin: "create" | "fromWire" | "decode",
): Accepted {
  const key = `${kind} ${depth} ${origin}`;
  let accepted = completions.get(key);
  if (accepted === undefined) {
    accepted =
      origin === "decode"
        ? codec(kind).decode(document(kind, depth))
        : codec(kind)[origin](candidate(kind, depth));
    completions.set(key, accepted);
  }
  return accepted;
}

for (const kind of ["Node", "Nest", "Choice"] as const) {
  for (const depth of [64, 128, 1000, deep]) {
    for (const origin of ["create", "fromWire", "decode"] as const) {
      test(`${kind} ${origin} completes depth ${depth} into a frozen value that create reuses`, () => {
        const accepted = complete(kind, depth, origin);
        expect(accepted.isOk()).toBe(true);
        const completed = accepted.unwrap().value;
        expect(depthOf(completed, kind)).toBe(depth);
        expect(Object.isFrozen(completed)).toBe(true);
        expect(codec(kind).create(completed).unwrap().value).toBe(completed);
      });

      test(`${kind} encode writes the exact document of a ${origin} completion at depth ${depth}`, () => {
        const completed = complete(kind, depth, origin).unwrap().value;
        expect(codec(kind).encode(completed).unwrap()).toBe(document(kind, depth));
      });

      test(`${kind} toWire and fromWire carry a ${origin} completion at depth ${depth}`, () => {
        const completed = complete(kind, depth, origin).unwrap().value;
        const wire = codec(kind).toWire(completed).unwrap();
        expect(Object.is(wire, completed)).toBe(false);
        expect(depthOf(wire, kind)).toBe(depth);
        expect(codec(kind).fromWire(wire).isOk()).toBe(true);
      });
    }
  }

  test(`deep ${kind} semantic failures retain precise paths without publishing a partial root`, () => {
    const prefix =
      kind === "Nest" ? "[" : kind === "Choice" ? '{"kind":"link","next":' : '{"next":';
    const suffix = kind === "Nest" ? "]" : "}";
    const rejected = codec(kind).decode(prefix.repeat(deep) + "null" + suffix.repeat(deep));
    const path = (kind === "Nest" ? "/0" : "/next").repeat(deep);
    expect(rejected.unwrapErr()).toEqual({ violations: [{ path, rule: "null" }], diagnostics: [] });
    expect(codec(kind).decode(document(kind, 0)).isOk()).toBe(true);
  });
}

test("declared cycles reject while unknown getters and cycles are never traversed", () => {
  const input: Record<string, unknown> = {};
  input["ignored"] = input;
  Object.defineProperty(input, "getter", {
    enumerable: true,
    get: () => {
      throw new Error("unknown getter invoked");
    },
  });
  const accepted = codec("Node").create(input).unwrap();
  expect(accepted.diagnostics).toEqual([
    { path: "", key: "ignored" },
    { path: "", key: "getter" },
  ]);
  expect(codec("Node").encode(accepted.value).unwrap()).toBe("{}");
  input["next"] = input;
  expect(codec("Node").create(input).unwrapErr()).toEqual({
    violations: [{ path: "/next", rule: "type" }],
    diagnostics: accepted.diagnostics,
  });
  expect(codec("Node").create({}).isOk()).toBe(true);
});

test("DAG occurrences retain independent wire ownership and accepted children are reused", () => {
  const child = codec("Node").create({ next: {} }).unwrap().value;
  const completed = codec("Pair").create({ left: child, right: child }).unwrap().value as Record<
    string,
    unknown
  >;
  expect(completed["left"]).toBe(child);
  expect(completed["right"]).toBe(child);
  const wire = codec("Pair").toWire(completed).unwrap() as Record<string, unknown>;
  expect(wire["left"]).not.toBe(wire["right"]);
  expect(codec("Pair").encode(completed).unwrap()).toBe('{"left":{"next":{}},"right":{"next":{}}}');
  const shared = { next: {} };
  expect(codec("Pair").create({ left: shared, right: shared }).isOk()).toBe(true);
  const array = codec("Nest").create([[]]).unwrap().value;
  expect(codec("Narrow").create({ items: array }).unwrapErr().violations).toEqual([
    { path: "/items", rule: "maxItems" },
  ]);
});

/** Generated provider input acceptance that supplies declared defaults */
const accept = generated.contract["acceptMeasure"] as (input: unknown) => Accepted;

/** Canonical provider input deep in its node field, completed once at collection so the tests time only the provider acceptance */
const ordinary = codec("Payload")
  .create({ node: candidate("Node", deep), nest: [], choice: { kind: "link" } })
  .unwrap().value;

/** Provider acceptance of the deep ordinary input, computed once and shared by its tests */
let effective: Accepted | undefined;

test("deep provider defaults use effective provenance", () => {
  effective ??= accept(ordinary);
  let depth = -1;
  let labelled = 0;
  for (
    let current = (effective.unwrap().value as Record<string, unknown>)["node"] as
      | Record<string, unknown>
      | undefined;
    current !== undefined;
    current = current["next"] as Record<string, unknown> | undefined
  ) {
    depth++;
    if (current["label"] === "default") labelled++;
  }
  expect({ depth, labelled }).toEqual({ depth: deep, labelled: deep + 1 });
});

test("deep provider defaults accept an effective input as it is", () => {
  effective ??= accept(ordinary);
  const value = effective.unwrap().value;
  expect(accept(value).unwrap().value).toBe(value);
});

test("provider defaults never repair null", () => {
  expect(
    accept({ node: { label: null }, nest: [], choice: { kind: "link" } }).unwrapErr().violations,
  ).toEqual([{ path: "/node/label", rule: "null" }]);
  expect(
    accept({ node: { label: undefined }, nest: [], choice: { kind: "link" } }).unwrapErr()
      .violations,
  ).toEqual([{ path: "/node/label", rule: "undefined" }]);
});

/**
 * Actual generated HTTP provider with byte collection at the host boundary
 * @param handlers - Canonical operation implementations
 * @returns Executed provider
 */
function provider(handlers: unknown): {
  handleHttp(request: Request): Run<{ readonly value: Response }>;
} {
  const create = generated.provider["createProvider"] as (
    handlers: unknown,
    readBody: unknown,
  ) => { handleHttp(request: Request): Run<{ readonly value: Response }> };
  return create(
    handlers,
    (request: Request) =>
      new AsyncResult(request.arrayBuffer().then((buffer) => Ok(new Uint8Array(buffer)))),
  );
}

for (const [kind, field] of [
  ["Node", "node"],
  ["Nest", "nest"],
  ["Choice", "choice"],
] as const) {
  /** Canonical operation input deep in one field, completed once at collection so the test times only the HTTP exchange */
  const payload = codec("Payload")
    .create({ node: {}, nest: [], choice: { kind: "link" }, [field]: candidate(kind, deep) })
    .unwrap().value;
  test(`actual generated HTTP provider and client process a deep ${kind} input`, async () => {
    let calls = 0;
    const handlers = {
      measure:
        (input: Record<string, unknown>): Run<unknown> =>
        () => {
          calls++;
          const count =
            depthOf(input["node"], "Node") +
            depthOf(input["nest"], "Nest") +
            depthOf(input["choice"], "Choice");
          const value = codec("Count").create(count).unwrap().value;
          return new AsyncResult(Promise.resolve(Ok({ case: "Measured", value })));
        },
    };
    const served = provider(handlers);
    const signal = new AbortController().signal;
    let sends = 0;
    const createClient = generated.client["createHttpClient"] as (options: unknown) => {
      measure(input: unknown): Run<{ readonly case: string; readonly value: number }>;
    };
    const client = createClient({
      baseUrl: "http://localhost",
      transport: {
        request: (request: Request) => {
          sends++;
          return served
            .handleHttp(request)(undefined, signal, Infinity)
            .map((accepted) => accepted.value);
        },
        readBody: (response: Response) =>
          new AsyncResult(response.arrayBuffer().then((buffer) => Ok(new Uint8Array(buffer)))),
      },
    });
    const result = await client.measure(payload)(undefined, signal, Infinity);
    expect(result.unwrap()).toEqual({ case: "Measured", value: deep });
    expect(calls).toBe(1);
    expect(sends).toBe(1);
  });
}
