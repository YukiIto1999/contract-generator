import { expect, test } from "vite-plus/test";
import type { ContractModel } from "../../../model/contract-model.js";
import { renderRust } from "../../../targets/rust/render-rust.js";
import { codesFrom, modelFrom } from "./profile-source.fixture.js";

/** Rust rendering of a compiled contract
 * @param model - Compiled contract
 * @returns Generated Rust text, or the target issues as code and reason
 */
function rust(model: ContractModel): { text: string; issues: readonly string[] } {
  const rendered = renderRust(model, {
    targets: ["rust"],
    rustCratePrefix: "probe",
    csharpNamespace: "Probe",
    typescriptEffectModule: undefined,
  });
  return rendered.isOk()
    ? { text: rendered.value.map((file) => file.content).join("\n"), issues: [] }
    : { text: "", issues: rendered.error.map((issue) => `${issue.code}: ${issue.reason}`) };
}

/** Multipart operation source with a single text part and a repeated file part
 * @param limits - Second @@httpMultipart argument, empty for none
 * @returns Complete contract source
 */
function limitedSource(limits: string): string {
  return `namespace Public;
    @filePart model File { contentType: string; filename?: string; contents: bytes; }
    @outcomes union Result { ok: void }
    op send(title: string, @maxItems(3) pages: File[]): Result;
    @@publish(send, #["http"]);
    @@httpBinding(send, "POST", "/send", "*");
    @@httpMultipart(send${limits});
    @@httpResult(send, "ok", 204);`;
}

/** Download operation source whose outcome is a streamed file
 * @param mapping - @@httpResult declarations of the file outcome
 * @param extra - Further declarations
 * @returns Complete contract source
 */
function fileSource(mapping: string, extra = ""): string {
  return `namespace Public;
    @outcomes union Result { file: ContractGenerator.StreamedFile, missing: void }
    op fetch(id: string): Result;
    @@publish(fetch, #["http"]);
    @@httpBinding(fetch, "GET", "/files/{id}");
    @@httpParameter(fetch, "id", "path", "id");
    ${mapping}
    @@httpResult(fetch, "missing", 204);
    ${extra}`;
}

test("a multipart part limit bounds the named part and each element of a repeated part", async () => {
  const model = await modelFrom(limitedSource(", #{ pages: 1000, title: 64 }"));
  expect(model.operations[0]?.http?.body).toEqual({
    kind: "multipart",
    parts: [
      { parameter: "pages", kind: "file", repeated: true, maxBytes: 1000 },
      { parameter: "title", kind: "text", repeated: false, maxBytes: 64 },
    ],
  });
});

test.each([
  ["a limit for no part", ", #{ cover: 10 }", "unknown-part-limit"],
  ["a zero limit", ", #{ title: 0 }", "invalid-part-limit"],
  ["a negative limit", ", #{ title: -1 }", "invalid-part-limit"],
])("multipart rejects %s", async (_name, limits, expected) => {
  expect(await codesFrom(limitedSource(limits))).toContain(expected);
});

test("a StreamedFile outcome is a file result selected by a media range", async () => {
  const model = await modelFrom(fileSource('@@httpResult(fetch, "file", 200, "image/*");'));
  const operation = model.operations[0];
  const file = operation?.outcomes.find((outcome) => outcome.name === "File");
  expect(file).toMatchObject({ file: true, rejection: false });
  expect(file?.type).toBeUndefined();
  expect(operation?.http?.results.find((result) => result.outcome === "File")?.mediaType).toBe(
    "image/*",
  );
});

test.each([
  [
    "a file result without media",
    fileSource('@@httpResult(fetch, "file", 200);'),
    "missing-media-type",
  ],
  [
    "a file result on a bodyless status",
    fileSource('@@httpResult(fetch, "file", 204, "image/png");'),
    "forbidden-response-body",
  ],
  [
    "a wildcard type with an exact subtype",
    fileSource('@@httpResult(fetch, "file", 200, "*/png");'),
    "invalid-media-type",
  ],
  [
    "a Content-Disposition selector on a file result",
    fileSource(
      '@@httpResult(fetch, "file", 200, "image/png", #{`Content-Disposition`: "attachment"});',
    ),
    "file-header-selector",
  ],
  [
    "a file result that overlaps another range",
    fileSource(
      '@@httpResult(fetch, "file", 200, "image/*"); @@httpResult(fetch, "other", 200, "image/png");',
    ).replace("missing: void }", "missing: void, other: ContractGenerator.StreamedFile }"),
    "ambiguous-http-outcome",
  ],
  [
    "a file outcome of an IPC binding",
    fileSource(
      '@@httpResult(fetch, "file", 200, "application/pdf");',
      '@@publish(fetch, #["http", "ipc"]); @@ipcBinding(fetch, "fetch"); @@ipcResult(fetch, "missing", "missing");',
    ).replace('@@publish(fetch, #["http"]);', ""),
    "unsupported-ipc-file",
  ],
])("streamed files reject %s", async (_name, source, expected) => {
  expect(await codesFrom(source)).toContain(expected);
});

test.each([
  [
    "a media range for a bytes payload",
    `namespace Public; @outcomes union Result { image: bytes } op load(): Result; @@publish(load, #["http"]); @@httpBinding(load, "GET", "/load"); @@httpResult(load, "image", 200, "image/*");`,
    "media-range-result",
  ],
  [
    "a StreamedFile field",
    `namespace Public; model Holder { file: ContractGenerator.StreamedFile; } @outcomes union Result { held: Holder } op load(): Result; @@publish(load, #["http"]); @@httpBinding(load, "GET", "/load"); @@httpResult(load, "held", 200, "application/json");`,
    "misplaced-streamed-file",
  ],
])("contracts reject %s", async (_name, source, expected) => {
  expect(await codesFrom(source)).toContain(expected);
});

test("Rust bounds each limited part and each element of a repeated limited part", async () => {
  const generated = rust(await modelFrom(limitedSource(", #{ pages: 1000, title: 64 }")));
  expect(generated.issues).toEqual([]);
  expect(generated.text).toContain('if part.body.len() > 64 { return Err(form_limit("/title")); }');
  expect(generated.text).toContain(
    'if part.body.len() > 1000 { return Err(form_limit(&format!("{}/{}", "/pages", repeated_pages.len()))); }',
  );
});

test("Rust refuses a StreamedFile outcome at generation instead of dropping it", async () => {
  const generated = rust(
    await modelFrom(fileSource('@@httpResult(fetch, "file", 200, "image/*");')),
  );
  expect(generated.issues).toContain(
    "rust-unsupported: A StreamedFile outcome has no Rust stream representation",
  );
});
