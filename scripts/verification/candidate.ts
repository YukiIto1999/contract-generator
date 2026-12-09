import { execFileSync, spawnSync } from "node:child_process";
import { constants } from "node:os";

/** Output of one git command
 * @param args - Arguments after `git`
 * @returns Standard output without the trailing newline, keeping the leading status columns of `git status --porcelain`
 */
function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trimEnd();
}

/** Refuses a checkout whose content differs from its HEAD, so the judgment belongs to the commit that is sent
 * @param moment - When the check runs, for the message
 * @throws {@link Error} Uncommitted changes, untracked files included and ignored files not counted
 */
function requireClean(moment: string): void {
  const changes = git("status", "--porcelain", "--untracked-files=all");
  if (changes !== "")
    throw new Error(
      `The checkout has uncommitted changes ${moment}; run the acceptance on the commit that is sent:\n${changes}`,
    );
}

/** Runs the acceptance command given as arguments on a clean checkout and confirms that the checkout still holds the same commit
 * @returns Exit status of the command, or 128 plus the number of the signal that ended it
 * @throws {@link Error} A missing command, a checkout that is not clean at the start or the end, or a HEAD that moved during the run
 */
function main(): number {
  const [command, ...args] = process.argv.slice(2);
  if (command === undefined) throw new Error("Expected the acceptance command as arguments");
  requireClean("at the start");
  const candidate = git("rev-parse", "HEAD");
  console.error(`Acceptance of the candidate ${candidate}`);
  const run = spawnSync(command, args, { stdio: "inherit" });
  if (run.error !== undefined) throw run.error;
  if (git("rev-parse", "HEAD") !== candidate)
    throw new Error(`HEAD moved from the candidate ${candidate} during the run`);
  requireClean("at the end");
  return run.signal === null ? (run.status ?? 1) : 128 + constants.signals[run.signal];
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
