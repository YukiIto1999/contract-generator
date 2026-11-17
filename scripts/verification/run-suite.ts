import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { verificationEnvironment } from "./environment.ts";
import { sandboxPrefix } from "./sandbox.ts";
import { parseSuite, sizeOf } from "./suites.ts";

/** Ignored directory of the per-collection test reports that the release summary reads */
const reportDirectory = "work/verification";
/** Flag that makes the rust collection prove the exact supported minimum */
const exactMinimumFlag = "--exact-minimum";

/** One command run to completion with the output of the caller
 * @param command - Executable and literal arguments
 * @param env - Explicit non-secret execution environment
 * @throws {@link Error} A command that cannot start, ends with a signal or exits with a nonzero status
 */
function run(command: readonly string[], env: NodeJS.ProcessEnv): void {
  const result = spawnSync(command[0]!, command.slice(1), { env, stdio: "inherit" });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0 || result.signal !== null)
    throw new Error(
      `${command.slice(-4).join(" ")} failed: status ${result.status}; signal ${result.signal}`,
    );
}

/** One test collection inside its resource wrapper, preceded by the isolation preflight of the same wrapper
 *
 * A run without module arguments is the whole collection: the acceptance reporter requires exactly the
 * discovered modules of the collection and writes the report that the build graph keeps as the output of the
 * task. Module arguments select a focused local run, which the reporter checks for completeness of what it ran
 * and which never writes that report, so a focused run cannot stand in for the collection.
 * @throws {@link Error} Unknown collection, failed isolation preflight, failed run or a whole run without its report
 */
function main(): void {
  const arguments_ = process.argv.slice(2);
  const exact = arguments_.includes(exactMinimumFlag);
  const [selection, ...focus] = arguments_.filter((argument) => argument !== exactMinimumFlag);
  if (selection === undefined) throw new Error("Expected the name of a test collection");
  const suite = parseSuite(selection);
  if (exact && suite !== "rust") throw new Error(`${exactMinimumFlag} applies to rust only`);
  const env = verificationEnvironment();
  const size = sizeOf(suite);
  const wrapper = sandboxPrefix(size, env);
  run([...wrapper, process.execPath, "scripts/verification/sandbox-probe.ts", size], env);
  const focused = focus.length > 0;
  const report = join(reportDirectory, `${suite}${exact ? "-minimum" : ""}.tests.json`);
  if (!focused) {
    mkdirSync(reportDirectory, { recursive: true });
    rmSync(report, { force: true });
  }
  run([...wrapper, process.execPath, "node_modules/vite-plus/bin/vp", "test", "run", ...focus], {
    ...env,
    CONTRACT_TEST_SUITE: suite,
    ...(focused ? { CONTRACT_TEST_FOCUSED: "1" } : { CONTRACT_TEST_REPORT: report }),
    ...(exact ? { RUST_CONTRACT_EXACT_MINIMUM: "1" } : {}),
  });
  if (!focused && !existsSync(report)) throw new Error(`The ${suite} run wrote no test report`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
