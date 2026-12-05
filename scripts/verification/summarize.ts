import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { probe, verificationEnvironment } from "./environment.ts";
import { releaseSummary, summarizedCollections } from "./release-summary.ts";

/** Ignored local directory of the test reports that every collection task writes */
const directory = "work/verification";

/** Output of one git command
 * @param args - Arguments after `git`
 * @returns Trimmed standard output
 */
function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/** Stored test report of a collection
 * @param name - Report name
 * @returns Parsed report, or no report when the task has not written one
 */
function readReport(name: string): unknown {
  const path = join(directory, `${name}.tests.json`);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
}

/** Prints the text of the annotated release tag, built from the reports that `verify:push` has just left
 *
 * The Nx target depends on verify-push, so every report belongs to the inputs of this checkout:
 * the graph ran each task or restored its output from the content cache, then writes this text to release-summary.txt.
 * @throws {@link Error} A checkout with uncommitted changes, a report that is missing or records no passed test, or a missing tool
 */
function main(): void {
  if (git("status", "--porcelain") !== "")
    throw new Error(
      "The checkout has uncommitted changes; summarize the commit that the tag names",
    );
  const env = verificationEnvironment();
  const reports = Object.fromEntries(
    summarizedCollections.map(([, report]) => [report, readReport(report)]),
  );
  const toolchain = {
    node: process.version,
    dotnet: probe(["dotnet", "--info"], env),
    rustc: probe([env.RUSTC ?? "rustc", "-vV"], env),
    cargo: probe(["cargo", "-vV"], env),
    webkit: probe(["pkg-config", "--modversion", "gtk+-3.0", "webkit2gtk-4.1", "libsoup-3.0"], env),
  };
  process.stdout.write(releaseSummary(git("rev-parse", "HEAD"), toolchain, reports));
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
