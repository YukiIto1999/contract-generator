import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareNativeFixtures } from "./native-fixtures/prepare.ts";
import { auditNativePackages } from "./native-fixtures/restore-audit.ts";
import { fetchRustCrates } from "./native-fixtures/rust-crates.ts";
import { nixHashPath } from "./native-fixtures/source.ts";
import { hostEnvironment } from "./verification/environment.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const environment = hostEnvironment();

try {
  const prepared = await prepareNativeFixtures({
    root,
    environment,
    hashSource: nixHashPath,
  });
  if (prepared.isErr()) {
    console.error(`prepare-native-fixtures: ${prepared.error.message}`);
    process.exitCode = 1;
  } else {
    console.log(`Prepared pinned native sources in ${prepared.value.destination}`);
    for (const source of prepared.value.sources) {
      console.log(`${source.dependency.input}: ${source.revision}`);
    }
    const audited = auditNativePackages(root, environment);
    if (audited.isErr()) {
      console.error(`prepare-native-fixtures: ${audited.error}`);
      process.exitCode = 1;
    } else {
      console.log(`Audited ${audited.value.packages} NuGet packages`);
      console.log(`Receipt: ${audited.value.receipt}`);
    }
    const crates = fetchRustCrates(environment);
    if (crates.isErr()) {
      console.error(`prepare-native-fixtures: ${crates.error}`);
      process.exitCode = 1;
    } else {
      console.log(`Fetched the closure of ${crates.value} pinned Rust crates`);
    }
  }
} catch (error) {
  console.error("prepare-native-fixtures:", error);
  process.exitCode = 1;
}
