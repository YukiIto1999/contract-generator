import { spawnSync } from "node:child_process";
import { expect, test } from "vite-plus/test";
import { probe, verificationEnvironment } from "../../../scripts/verification/environment.ts";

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
