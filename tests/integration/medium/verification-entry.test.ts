import { spawnSync } from "node:child_process";
import { expect, test } from "vite-plus/test";
import { probe, verificationEnvironment } from "../../../scripts/verification/environment.ts";
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

test.each([
  [["nonexistent"], "Unknown test collection: nonexistent"],
  [["small", "--exact-minimum"], "--exact-minimum applies to rust only"],
  [[], "Expected the name of a test collection"],
])("the launcher refuses the arguments %j before it starts a runner", (args, message) => {
  const result = spawnSync(process.execPath, ["scripts/verification/run-suite.ts", ...args], {
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(message);
});

test("missing required native tooling is a failure rather than a skip", () => {
  expect(() =>
    probe(["contract-generator-nonexistent-required-tool", "--version"], verificationEnvironment()),
  ).toThrow("Required environment unavailable");
});

test("a failed isolation preflight invalidates the previous collection report", () => {
  const root = mkdtempSync(join(tmpdir(), "contract-collection-report-"));
  const report = join(root, "work/verification/small.tests.json");
  try {
    mkdirSync(dirname(report), { recursive: true });
    writeFileSync(report, JSON.stringify({ modules: ["previous"], ids: ["previous"] }));
    const result = spawnSync(
      process.execPath,
      [resolve("scripts/verification/run-suite.ts"), "small"],
      {
        cwd: root,
        env: { ...verificationEnvironment(), PATH: join(root, "missing-tools") },
        encoding: "utf8",
      },
    );
    expect(result.status).toBe(1);
    expect(existsSync(report)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
