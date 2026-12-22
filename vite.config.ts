import { readFileSync } from "node:fs";
import { defineConfig } from "vite-plus";
import { ceilingSeconds } from "./scripts/verification/ceiling.ts";
import { acceptanceSelection } from "./scripts/verification/environment.ts";
import { selectedSuites } from "./scripts/verification/suites.ts";
import { smallPool } from "./scripts/verification/small-pool.ts";

/** Collection selected by the size runner, or every collection for local feedback */
const suite = acceptanceSelection().suite;

/** Small runner: worker without readable paths, test graph served from memory, no snapshot files */
const smallRunner = {
  pool: smallPool,
  fsModuleCache: false,
  server: { deps: { inline: true as const } },
  snapshotEnvironment: "./scripts/verification/small-snapshots.ts",
};

/**
 * Default bound of one test or hook: the acceptance ceiling of tiergate.json, not Vitest's 5 seconds, which fails a correct test that
 * shares the CPU with other builds. Only a run that does not end is to be stopped, and the ceiling already stops it.
 */
const testBound =
  ceilingSeconds(readFileSync(new URL("./tiergate.json", import.meta.url), "utf8"), "verify-push") *
  1000;

/** Consumer-owned compiler dependency excluded from the emitter bundle */
export default defineConfig({
  build: {
    lib: { entry: "src/index.ts", formats: ["es"], fileName: "index" },
    rolldownOptions: {
      external: [
        /^@typespec\//,
        /^node:/,
        "@eslint-community/regexpp",
        "re2js",
        "ts-results-es",
        "lossless-json",
      ],
    },
    sourcemap: true,
  },
  test: {
    include: selectedSuites(suite),
    testTimeout: testBound,
    hookTimeout: testBound,
    reporters: ["default", "./scripts/verification/reporter.ts"],
    ...(suite === "small" ? smallRunner : {}),
  },
  lint: {
    options: { typeAware: true, typeCheck: false, denyWarnings: true },
    ignorePatterns: [
      "tests/fixtures/contracts/**",
      "tests/fixtures/csharp/**",
      "tests/fixtures/rust/**",
      "tests/fixtures/typescript/**",
      "tests/fixtures/tauri/viewer.ts",
      "work/**",
    ],
    rules: {
      "typescript/switch-exhaustiveness-check": "error",
      "max-lines": "error",
      "max-lines-per-function": "error",
      "max-depth": "error",
    },
  },
  fmt: { semi: true, singleQuote: false },
});
