import { fetchRustCrates } from "./native-fixtures/rust-crates.ts";
import { hostEnvironment } from "./verification/environment.ts";

try {
  const crates = fetchRustCrates(hostEnvironment());
  if (crates.isErr()) {
    console.error(`fetch-rust-crates: ${crates.error}`);
    process.exitCode = 1;
  } else {
    console.log(`Fetched the closure of ${crates.value} pinned Rust crates`);
  }
} catch (error) {
  console.error("fetch-rust-crates:", error);
  process.exitCode = 1;
}
