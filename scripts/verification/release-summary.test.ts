import { expect, test } from "vite-plus/test";
import { releaseSummary, type Toolchain } from "./release-summary.ts";

/** Commit that the summary names */
const commit = "8ab42f0a1b2c3d4e5f60718293a4b5c6d7e8f901";

/** Tool identities of the environment that ran the acceptance */
const toolchain: Toolchain = {
  node: "v24.21.0",
  dotnet: ".NET SDK:\n Version:           10.0.201\n Commit:            4d3023de60\n",
  rustc: "rustc 1.94.0 (4a4ef493e 2026-03-02)\nbinary: rustc\nrelease: 1.94.0\n",
  cargo: "cargo 1.94.0 (85eff7c80 2026-01-15)\nrelease: 1.94.0\n",
  webkit: "3.24.43\n2.50.1\n3.6.5\n",
};

/**
 * Report of a test collection
 * @param name - Report name
 * @param tests - Passed test identities
 * @param modules - Completed modules
 * @returns Report as the acceptance reporter writes it
 */
function report(name: string, tests: number, modules: number): unknown {
  return {
    modules: Array.from({ length: modules }, (_, index) => `${name}/${index}.test.ts`),
    ids: Array.from({ length: tests }, (_, index) => `${name}-${index}`),
  };
}

/** Reports of a complete passing `verify:push` */
function complete(): Record<string, unknown> {
  return {
    small: report("small", 120, 25),
    profile: report("profile", 40, 20),
    arch: report("arch", 3, 1),
    local: report("local", 30, 9),
    typescript: report("typescript", 12, 1),
    csharp: report("csharp", 210, 25),
    "rust-minimum": report("rust-minimum", 80, 8),
    tauri: report("tauri", 5, 1),
  };
}

test("the summary names the commit, the toolchain and the count of every collection", () => {
  expect(releaseSummary(commit, toolchain, complete())).toBe(
    [
      "verify:push summary",
      `commit: ${commit}`,
      "node: v24.21.0",
      "dotnet SDK: 10.0.201",
      "rustc: 1.94.0",
      "cargo: 1.94.0",
      "gtk+-3.0: 3.24.43",
      "webkit2gtk-4.1: 2.50.1",
      "libsoup-3.0: 3.6.5",
      "build: passed",
      "typecheck: passed",
      "check: passed",
      "small: 120 tests in 25 modules",
      "profile: 40 tests in 20 modules",
      "arch: 3 tests in 1 module",
      "local: 30 tests in 9 modules",
      "typescript: 12 tests in 1 module",
      "csharp: 210 tests in 25 modules",
      "rust: 80 tests in 8 modules",
      "tauri: 5 tests in 1 module",
      "",
    ].join("\n"),
  );
});

test("a collection without a report stops the summary and is named", () => {
  const reports = complete();
  delete reports["csharp"];
  expect(() => releaseSummary(commit, toolchain, reports)).toThrow(/csharp/);
});

test("the rust count comes from the exact-minimum run and not from the ordinary rust report", () => {
  const reports = complete();
  delete reports["rust-minimum"];
  expect(() =>
    releaseSummary(commit, toolchain, { ...reports, rust: report("rust", 80, 8) }),
  ).toThrow(/rust-minimum/);
});

test("a collection without a passed test is not summarized as a success", () => {
  expect(() =>
    releaseSummary(commit, toolchain, { ...complete(), small: report("small", 0, 1) }),
  ).toThrow(/small/);
});

test("a toolchain identity without a release is refused", () => {
  expect(() =>
    releaseSummary(commit, { ...toolchain, rustc: "rustc nightly" }, complete()),
  ).toThrow(/rustc/);
});
