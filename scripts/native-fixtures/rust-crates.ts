import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Err, Ok, type Result } from "ts-results-es";
import { rustDependencies, rustManifests } from "../../src/targets/rust/dependencies.ts";

/** Ceiling for one fetch that may download the whole dependency closure */
const fetchTimeout = 900_000;
/** Largest number of output lines that a failure report repeats */
const reportedLines = 20;

/**
 * Resolves the exact direct pins of generated Rust crates against the registry and fetches their closure into the Cargo cache that the offline
 * Rust acceptance reads. Cargo refuses an exact pin to a yanked or missing version, so a pin that consumers can no longer resolve fails here,
 * before the acceptance, naming the crate, instead of as an offline resolution failure in every Rust test file.
 * @param environment - Environment of Cargo, including `CARGO_HOME`
 * @returns Number of direct pins, or the Cargo failure
 */
export function fetchRustCrates(environment: NodeJS.ProcessEnv): Result<number, string> {
  const directory = mkdtempSync(join(tmpdir(), "contract-generator-rust-crates-"));
  try {
    for (const file of rustManifests("prepare")) {
      const path = join(directory, file.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
      if (file.path.endsWith("/Cargo.toml") && file.path !== "rust/Cargo.toml") {
        mkdirSync(join(dirname(path), "src"), { recursive: true });
        writeFileSync(join(dirname(path), "src/lib.rs"), "");
      }
    }
    const fetched = spawnSync(
      "cargo",
      ["fetch", "--manifest-path", join(directory, "rust/Cargo.toml")],
      {
        env: { ...environment, CARGO_NET_OFFLINE: "false" },
        encoding: "utf8",
        timeout: fetchTimeout,
      },
    );
    if (fetched.error !== undefined) return Err(`cargo fetch: ${fetched.error.message}`);
    if (fetched.status !== 0) {
      const lines = fetched.stderr.trim().split("\n").slice(-reportedLines).join("\n");
      return Err(
        `cargo fetch of the pinned generated Rust dependencies failed; a yanked or missing pin in src/targets/rust/dependencies.ts must move to a released version:\n${lines}`,
      );
    }
    return Ok(Object.keys(rustDependencies).length);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
