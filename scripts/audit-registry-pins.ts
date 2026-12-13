import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rustManifests } from "../src/targets/rust/dependencies.ts";
import { typescriptRuntimePackages } from "../src/targets/typescript/runtime-packages.ts";
import { auditReceiptFile } from "./native-fixtures/package-audit.ts";
import { cratePins, npmPins, nugetPins, type Pin } from "./registry-pins/pins.ts";
import { report, standings } from "./registry-pins/withdrawals.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Exit status by outcome: 1 for a withdrawn pin, 75 (`EX_TEMPFAIL`) when only an unanswered registry or a missing pin source left pins unverified */
const exitCodes = { available: 0, withdrawn: 1, unverified: 75 } as const;

try {
  const pins: Pin[] = cratePins(rustManifests("pins"));
  const problems: string[] = [];
  const npm = npmPins(readFileSync(join(root, "package.json"), "utf8"), typescriptRuntimePackages);
  if (npm.isOk()) pins.push(...npm.value);
  else problems.push(`npm: ${npm.error}`);
  const receipt = join(root, auditReceiptFile);
  const nuget = existsSync(receipt) ? nugetPins(readFileSync(receipt, "utf8")) : undefined;
  if (nuget === undefined)
    problems.push(
      `NuGet: no ${auditReceiptFile}; run npm run audit:native to record the restored packages`,
    );
  else if (nuget.isOk()) pins.push(...nuget.value);
  else problems.push(`NuGet: ${nuget.error}`);
  const outcome = report(await standings(pins, fetch), problems);
  const failed = outcome.outcome !== "available";
  for (const line of outcome.lines) (failed ? console.error : console.log)(line);
  if (failed) process.exitCode = exitCodes[outcome.outcome];
} catch (error) {
  console.error("audit-registry-pins:", error);
  process.exitCode = 1;
}
