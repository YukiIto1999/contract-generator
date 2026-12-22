import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { auditNativePackages } from "./native-fixtures/restore-audit.ts";
import { fetchRustCrates } from "./native-fixtures/rust-crates.ts";
import { hostEnvironment } from "./verification/environment.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

try {
  const environment = hostEnvironment();
  const audited = auditNativePackages(root, environment);
  if (audited.isErr()) {
    console.error(`audit-native-packages: ${audited.error}`);
    process.exitCode = 1;
  } else {
    console.log(`Audited ${audited.value.packages} NuGet packages`);
    console.log(`Receipt: ${audited.value.receipt}`);
  }
  const crates = fetchRustCrates(environment);
  if (crates.isErr()) {
    console.error(`audit-native-packages: ${crates.error}`);
    process.exitCode = 1;
  } else {
    console.log(`Resolved ${crates.value} pinned Rust crates`);
  }
} catch (error) {
  console.error("audit-native-packages:", error);
  process.exitCode = 1;
}
