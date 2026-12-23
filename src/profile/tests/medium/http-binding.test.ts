import { NoTarget, getSourceLocation } from "@typespec/compiler";
import { expect, test } from "vite-plus/test";
import { reportIssues } from "../../compile-contract.js";
import { codesFrom, httpSource, issuesFrom, modelFrom } from "./profile-source.fixture.js";

test.each([
  [
    "different exact statuses",
    '@@httpResult(execute, "first", 201, "application/json"); @@httpResult(execute, "second", 202, "application/json");',
  ],
  [
    "different media essences",
    '@@httpResult(execute, "first", 200, "application/json"); @@httpResult(execute, "second", 200, "application/problem+json");',
  ],
  [
    "disjoint header values",
    '@@httpResult(execute, "first", 200, "application/json", #{`X-Case`: "first"}); @@httpResult(execute, "second", 200, "APPLICATION/JSON; charset=utf-8", #{`x-case`: "second"});',
  ],
])("same-shaped payloads remain distinct through %s", async (_name, mappings) => {
  const model = await modelFrom(httpSource(mappings));
  expect(model.operations[0]?.http?.results.map((result) => result.outcome)).toEqual([
    "Done",
    "First",
    "Second",
  ]);
});

test.each([
  [
    "identical selectors",
    '@@httpResult(execute, "first", 200, "application/json"); @@httpResult(execute, "second", 200, "application/json");',
  ],
  [
    "subset header selectors",
    '@@httpResult(execute, "first", 200, "application/json", #{`x-case`: "same"}); @@httpResult(execute, "second", 200, "application/json", #{`x-case`: "same", `x-extra`: "present"});',
  ],
  [
    "independent headers can coexist",
    '@@httpResult(execute, "first", 200, "application/json", #{`x-left`: "a"}); @@httpResult(execute, "second", 200, "application/json", #{`x-right`: "b"});',
  ],
])("%s fail even when body shapes could be guessed", async (_name, mappings) => {
  const { issues, program } = await issuesFrom(httpSource(mappings));
  const conflicts = issues.filter((issue) => issue.code === "ambiguous-http-outcome");
  expect(conflicts.length).toBeGreaterThan(0);
  expect(new Set(conflicts.map((issue) => issue.origin.start)).size).toBe(2);
  expect(conflicts.every((issue) => issue.subject === "Public.execute")).toBe(true);
  expect(conflicts.every((issue) => issue.reason.includes("first and second"))).toBe(true);
  const before = program.diagnostics.length;
  reportIssues(program, issues);
  const reported = program.diagnostics.slice(before);
  expect(reported.length).toBe(issues.length);
  for (const diagnostic of reported) {
    expect(diagnostic.target).not.toBe(NoTarget);
    const location = getSourceLocation(diagnostic.target);
    expect(location?.file.path.endsWith("/main.tsp")).toBe(true);
    expect(location?.end).toBeGreaterThan(location?.pos ?? 0);
  }
});

test.each([
  [
    "void cannot have media",
    "void",
    '@@httpResult(run, "ok", 204, "application/json");',
    "void-media-type",
  ],
  [
    "JSON null cannot use a bodyless status",
    "null",
    '@@httpResult(run, "ok", 204, "application/json");',
    "forbidden-response-body",
  ],
  ["out of range status", "void", '@@httpResult(run, "ok", 700);', "invalid-http-status"],
])("%s", async (_name, payload, mapping, expected) => {
  const codes = await codesFrom(
    `namespace Public; @outcomes union Result { ok: ${payload} } op run(): Result; @@publish(run, #["http"]); @@httpBinding(run, "GET", "/run"); ${mapping}`,
  );
  expect(codes).toContain(expected);
});

test.each([
  ["success cannot use a gateway status", false, 503],
  ["rejection cannot use a success status", true, 200],
  ["success cannot use a redirect status", false, 302],
  ["rejection cannot use a redirect status", true, 302],
])("%s", async (_name, rejection, status) => {
  const codes = await codesFrom(
    `namespace Public; ${rejection ? "@error" : ""} model Payload { message: string; } @outcomes union Result { value: Payload } op run(): Result; @@publish(run, #["http"]); @@httpBinding(run, "GET", "/run"); @@httpResult(run, "value", ${status}, "application/json");`,
  );
  expect(codes).toContain("invalid-outcome-status");
});

test("missing request placements and mismatched path placeholders are not silently ignored", async () => {
  const codes = await codesFrom(`namespace Public;
    @outcomes union Result { ok: void }
    op run(id?: string, extra: string): Result;
    @@publish(run, #["http"]);
    @@httpBinding(run, "GET", "/run/{other}", "-");
    @@httpParameter(run, "id", "path", "id");
    @@httpResult(run, "ok", 204);`);
  expect(codes).toEqual(
    expect.arrayContaining([
      "optional-path-parameter",
      "missing-path-parameter",
      "unused-path-parameter",
      "missing-parameter-binding",
    ]),
  );
});

test("a bytes body parameter is a raw octet-stream request and any other body is JSON", async () => {
  const model = await modelFrom(`namespace Public;
    @outcomes union Result { ok: void }
    op upload(data: bytes): Result;
    op create(name: string): Result;
    @@publish(upload, #["http"]);
    @@httpBinding(upload, "POST", "/upload", "data");
    @@httpResult(upload, "ok", 204);
    @@publish(create, #["http"]);
    @@httpBinding(create, "POST", "/create");
    @@httpResult(create, "ok", 204);`);
  const media = (name: string) =>
    model.operations.find((operation) => operation.name === name)?.http?.requestMediaType;
  expect(media("upload")).toBe("application/octet-stream");
  expect(media("create")).toBe("application/json");
});

/** Two JSON operations of the public namespace Outer.Public, with the given body limit declarations
 * @param limits - @httpBodyLimit declarations
 * @returns Complete contract source
 */
function limitSource(limits: string): string {
  return `namespace Outer.Public;
    @outcomes union Result { ok: void }
    op create(name: string): Result;
    op rename(name: string): Result;
    @@publish(create, #["http"]);
    @@httpBinding(create, "POST", "/create");
    @@httpResult(create, "ok", 204);
    @@publish(rename, #["http"]);
    @@httpBinding(rename, "POST", "/rename");
    @@httpResult(rename, "ok", 204);
    ${limits}`;
}

test.each([
  ["nothing declares a limit", "", [undefined, undefined]],
  ["an enclosing namespace bounds every operation", "@@httpBodyLimit(Outer, 4096);", [4096, 4096]],
  [
    "the nearest namespace wins over an outer one",
    "@@httpBodyLimit(Outer, 4096); @@httpBodyLimit(Outer.Public, 1024);",
    [1024, 1024],
  ],
  [
    "an operation declaration wins over its namespace",
    "@@httpBodyLimit(Outer, 4096); @@httpBodyLimit(Outer.Public.rename, 64);",
    [4096, 64],
  ],
])("the request body limit when %s", async (_name, limits, expected) => {
  const model = await modelFrom(limitSource(limits), "Outer.Public");
  const limit = (name: string) =>
    model.operations.find((operation) => operation.name === name)?.http?.maxBodyBytes;
  expect([limit("create"), limit("rename")]).toEqual(expected);
});

test("a namespace declared in several places is bounded by its one limit declaration", async () => {
  const model = await modelFrom(
    `namespace Outer.Public {
      @outcomes union Result { ok: void }
      op create(name: string): Result;
    }
    namespace Outer.Public {
      op rename(name: string): Result;
    }
    @@publish(Outer.Public.create, #["http"]);
    @@httpBinding(Outer.Public.create, "POST", "/create");
    @@httpResult(Outer.Public.create, "ok", 204);
    @@publish(Outer.Public.rename, #["http"]);
    @@httpBinding(Outer.Public.rename, "POST", "/rename");
    @@httpResult(Outer.Public.rename, "ok", 204);
    @@httpBodyLimit(Outer, 4096);`,
    "Outer.Public",
  );
  expect(model.operations.map((operation) => operation.http?.maxBodyBytes)).toEqual([4096, 4096]);
});

test.each([
  [
    "a second declaration on one namespace",
    limitSource("@@httpBodyLimit(Outer, 4096); @@httpBodyLimit(Outer, 1024);"),
    "duplicate-body-limit",
    "Outer.Public",
  ],
  [
    "a limit that is not positive",
    limitSource("@@httpBodyLimit(Outer, 0);"),
    "invalid-body-limit",
    "Outer.Public",
  ],
  [
    "a second namespace declaration every operation overrides",
    limitSource(
      "@@httpBodyLimit(Outer, 4096); @@httpBodyLimit(Outer, 1024); @@httpBodyLimit(Outer.Public.create, 64); @@httpBodyLimit(Outer.Public.rename, 64);",
    ),
    "duplicate-body-limit",
    "Outer.Public",
  ],
  [
    "a namespace limit that is not positive and that every operation overrides",
    limitSource(
      "@@httpBodyLimit(Outer.Public, 0); @@httpBodyLimit(Outer.Public.create, 64); @@httpBodyLimit(Outer.Public.rename, 64);",
    ),
    "invalid-body-limit",
    "Outer.Public",
  ],
  [
    "a part limit the body limit can never reach",
    `${multipartSource("title: string").replace("@@httpMultipart(send);", "@@httpMultipart(send, #{ title: 2048 });")} @@httpBodyLimit(Public, 1024);`,
    "part-limit-exceeds-body-limit",
    "Public",
  ],
])("the request body limit rejects %s", async (_name, source, expected, namespace) => {
  expect(await codesFrom(source, namespace)).toContain(expected);
});

/** Multipart operation source with one file part model and the given parameters
 * @param parameters - Operation parameter list
 * @param selector - @httpBinding body selector
 * @param file - @filePart model members
 * @returns Complete contract source
 */
function multipartSource(
  parameters: string,
  selector = "*",
  file = "contentType: string; filename?: string; contents: bytes;",
): string {
  return `namespace Public;
    @filePart model File { ${file} }
    model Meta { note: string; }
    @outcomes union Result { ok: void }
    op send(${parameters}): Result;
    @@publish(send, #["http"]);
    @@httpBinding(send, "POST", "/send", "${selector}");
    @@httpMultipart(send);
    @@httpResult(send, "ok", 204);`;
}

test("a multipart body has one text, JSON or file part per remaining parameter", async () => {
  const model = await modelFrom(
    multipartSource("title: string, meta: Meta, labels: string[], cover: File, pages: File[]"),
  );
  const http = model.operations[0]?.http;
  expect(http?.requestMediaType).toBe("multipart/form-data");
  expect(http?.body).toEqual({
    kind: "multipart",
    parts: [
      { parameter: "cover", kind: "file", repeated: false },
      { parameter: "labels", kind: "json", repeated: false },
      { parameter: "meta", kind: "json", repeated: false },
      { parameter: "pages", kind: "file", repeated: true },
      { parameter: "title", kind: "text", repeated: false },
    ],
  });
});

test.each([
  [
    "a body selector other than *",
    multipartSource("title: string", "title"),
    "multipart-body-selector",
  ],
  ["a nullable text part", multipartSource("title: string | null"), "nullable-text-part"],
  ["a nullable file part", multipartSource("cover: File | null"), "nullable-file-part"],
  ["an optional repeated file part", multipartSource("pages?: File[]"), "ambiguous-repeated-part"],
  [
    "a file part model without contents",
    multipartSource("cover: File", "*", "contentType: string; name: string;"),
    "invalid-file-part",
  ],
  [
    "a part name needing escapes",
    multipartSource('@encodedName("application/json", "a\\"b") title: string'),
    "invalid-part-name",
  ],
])("multipart rejects %s", async (_name, source, expected) => {
  expect(await codesFrom(source)).toContain(expected);
});
