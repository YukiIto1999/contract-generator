import { expect, test } from "vite-plus/test";
import { suiteOf } from "./suites.ts";

test.each([
  ["src/targets/rust/render-rust.test.ts", "small"],
  ["scripts/verification/suites.test.ts", "small"],
  ["src/profile/tests/medium/union-types.test.ts", "profile"],
  ["src/profile/tests/medium/http-route.test.ts", "profile"],
  ["src/profile/tests/medium/safe-patterns.test.ts", "profile"],
  ["tests/arch/medium/module-boundaries.test.ts", "arch"],
  ["tests/integration/medium/rust-native-build.test.ts", "rust"],
  ["tests/integration/medium/rust-source-data.test.ts", "rust"],
  ["tests/integration/medium/csharp-source-data.test.ts", "csharp"],
  ["tests/integration/medium/safe-pattern-publication.test.ts", "local"],
  ["tests/integration/medium/tauri-webview.test.ts", "tauri"],
])("%s belongs to the %s collection", (path, suite) => {
  expect(suiteOf(path)).toBe(suite);
});

test.each([
  "tests/integration/large/unregistered.test.ts",
  "src/targets/tests/medium/unregistered.test.ts",
  "tests/integration/medium/unregistered.test.ts",
  "tests/integration/medium/nested/rust-codec.test.ts",
])("%s fails classification rather than disappearing from acceptance", (path) => {
  expect(() => suiteOf(path)).toThrow("Unclassified test module");
});
