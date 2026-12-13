import { expect, test } from "vite-plus/test";
import { codesFrom, modelFrom } from "./profile-source.fixture.js";

/**
 * GET operation bound to a route template that places every named parameter in the path
 * @param route - Route template
 * @param names - Path parameter names, which are also their placeholder names
 * @returns TypeSpec source for the operation
 */
function routed(route: string, names: readonly string[] = []): string {
  const parameters = names.map((name) => `${name}: string`).join(", ");
  const placements = names
    .map((name) => `@@httpParameter(run, "${name}", "path", "${name}");`)
    .join("\n");
  return `namespace Public;
    @outcomes union Result { ok: void }
    op run(${parameters}): Result;
    @@publish(run, #["http"]);
    @@httpBinding(run, "GET", ${JSON.stringify(route)}, "-");
    ${placements}
    @@httpResult(run, "ok", 204);`;
}

/**
 * Two GET operations whose routes are checked against each other
 * @param first - Route template of `first`, placing its `key: Key` parameter at `{key}` when present
 * @param second - Route template of `second`, placing its `key: Key` parameter at `{key}` when present
 * @param key - Declaration of the `Key` scalar
 * @returns TypeSpec source for the two operations
 */
function routePair(first: string, second: string, key: string): string {
  const operation = (name: string, route: string) => {
    const placed = route.includes("{key}");
    return `op ${name}(${placed ? "key: Key" : ""}): Result;
      @@publish(${name}, #["http"]);
      @@httpBinding(${name}, "GET", ${JSON.stringify(route)}, "-");
      ${placed ? `@@httpParameter(${name}, "key", "path", "key");` : ""}
      @@httpResult(${name}, "ok", 204);`;
  };
  return `namespace Public;
    ${key}
    @outcomes union Result { ok: void }
    ${operation("first", first)}
    ${operation("second", second)}`;
}

const uuidKey = `@format("uuid") scalar Key extends string;`;

test.each([
  ["a UUID placeholder and a word", "/runs/{key}", "/runs/summary", uuidKey],
  ["a UUID placeholder and a word in either order", "/runs/summary", "/runs/{key}", uuidKey],
  [
    "an integer placeholder and a word",
    "/items/{key}",
    "/items/latest",
    "scalar Key extends int64;",
  ],
  ["an unsigned placeholder and a word", "/items/{key}", "/items/-", "scalar Key extends uint64;"],
  [
    "a pattern placeholder and a word the pattern rejects",
    "/{key}/view",
    "/abc/view",
    `@pattern("^[A-Z]{3}$") scalar Key extends string;`,
  ],
  [
    "a length-bounded placeholder and a longer word",
    "/tags/{key}",
    "/tags/summary",
    "@maxLength(3) scalar Key extends string;",
  ],
  ["a UUID placeholder and a percent-encoded word", "/runs/{key}", "/runs/a%20b", uuidKey],
])("%s are distinct routes", async (_name, first, second, key) => {
  const model = await modelFrom(routePair(first, second, key));
  const paths = model.operations.map((operation) => operation.http?.path);
  expect(paths).toHaveLength(2);
  expect(paths).toEqual(expect.arrayContaining([first, second]));
});

test.each([
  [
    "an unconstrained string placeholder and a word",
    "/runs/{key}",
    "/runs/summary",
    "scalar Key extends string;",
  ],
  [
    "a pattern placeholder and a word the pattern accepts",
    "/{key}/view",
    "/ABC/view",
    `@pattern("^[A-Z]{3}$") scalar Key extends string;`,
  ],
  [
    "an integer placeholder and a digit-only word",
    "/items/{key}",
    "/items/42",
    "scalar Key extends int32;",
  ],
  [
    "an integer placeholder and a word holding a digit",
    "/items/{key}",
    "/items/v2",
    "scalar Key extends int64;",
  ],
  [
    "a boolean placeholder and a word",
    "/flags/{key}",
    "/flags/latest",
    "scalar Key extends boolean;",
  ],
  [
    "a UUID placeholder and a UUID word",
    "/runs/{key}",
    "/runs/2f1c4a5e-0b7d-4c1e-9a3f-6d8e2b1c0a9f",
    uuidKey,
  ],
  ["a UUID placeholder and a malformed escape", "/runs/{key}", "/runs/%zz", uuidKey],
])("%s stay ambiguous", async (_name, first, second, key) => {
  expect(await codesFrom(routePair(first, second, key))).toContain("ambiguous-http-route");
});

test("a literal excluded after the first literal and placeholder pair keeps the routes ambiguous", async () => {
  const source = `namespace Public;
    ${uuidKey}
    @outcomes union Result { ok: void }
    op byKey(scope: string, key: Key): Result;
    @@publish(byKey, #["http"]);
    @@httpBinding(byKey, "GET", "/runs/{key}/{scope}", "-");
    @@httpParameter(byKey, "key", "path", "key");
    @@httpParameter(byKey, "scope", "path", "scope");
    @@httpResult(byKey, "ok", 204);
    op summary(scope: string): Result;
    @@publish(summary, #["http"]);
    @@httpBinding(summary, "GET", "/{scope}/summary/x", "-");
    @@httpParameter(summary, "scope", "path", "scope");
    @@httpResult(summary, "ok", 204);`;
  expect(await codesFrom(source)).toContain("ambiguous-http-route");
});

test.each([
  ["a leading empty segment", "//run"],
  ["an inner empty segment", "/a//b"],
  ["a repeated trailing slash", "/a//"],
  ["a current-segment dot", "/a/./b"],
  ["a parent-segment dot", "/a/.."],
  ["a leading parent-segment dot", "/../a"],
  ["a percent-encoded dot", "/a/%2e/b"],
  ["a percent-encoded parent segment in either letter case", "/a/%2E%2e"],
  ["a parent segment spelled with a dot and an encoded dot", "/a/.%2E/b"],
  ["a parent segment spelled with an encoded dot and a dot", "/a/%2e./b"],
  ["a backslash that URL parsers read as a slash", "/\\attacker/x"],
])("a route with %s is rejected before generation", async (_name, route) => {
  expect(await codesFrom(routed(route))).toContain("invalid-http-path");
});

test.each([
  ["a literal after the placeholder", "/files/{name}.json"],
  ["two placeholders", "/files/{left}{right}"],
  ["a literal before the placeholder", "/files/v{name}"],
  ["an unclosed placeholder", "/files/{name"],
])(
  "a segment with %s is rejected because a placeholder fills a whole segment",
  async (_name, route) => {
    expect(await codesFrom(routed(route, ["name", "left", "right"]))).toContain(
      "invalid-http-path",
    );
  },
);

test.each([
  ["the root", "/", []],
  ["a literal route", "/run", []],
  ["a trailing slash", "/run/", []],
  ["a leading placeholder", "/{tenant}/{item}/archive", ["tenant", "item"]],
  ["a placeholder before a trailing slash", "/files/{name}/", ["name"]],
  ["dots inside a segment name", "/v1.0/.well-known/a..b/...", []],
  ["a percent-encoded slash", "/a%2Fb/c", []],
])("%s is a valid route", async (_name, route, names) => {
  const model = await modelFrom(routed(route, names));
  expect(model.operations[0]?.http?.path).toBe(route);
});
