import { readFileSync } from "node:fs";

/** Ceiling that `tiergate.json` declares for an entry task, which only stops a run that does not end
 * @param declaration - Text of `tiergate.json`
 * @param stage - Entry task name such as `verify` or `verify-push`
 * @returns Whole-run seconds
 * @throws {@link Error} Missing, non-finite or non-positive ceiling, which `timeout` would read as no limit or reject late
 */
export function ceilingSeconds(declaration: string, stage: string): number {
  const budget: Record<string, { seconds?: number } | undefined> = JSON.parse(declaration);
  const seconds = budget[stage]?.seconds ?? Number.NaN;
  if (!Number.isFinite(seconds) || !(seconds > 0))
    throw new Error(`Missing finite ${stage} seconds resource ceiling in tiergate.json`);
  return seconds;
}

/** Prints the ceiling of the stage named by the first argument, for the `timeout` that wraps the build graph run */
function main(): void {
  const stage = process.argv[2];
  if (stage === undefined) throw new Error("Expected an entry task name of tiergate.json");
  process.stdout.write(`${ceilingSeconds(readFileSync("tiergate.json", "utf8"), stage)}\n`);
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
