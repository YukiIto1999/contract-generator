import { expect, test, vi } from "vite-plus/test";
import { verificationEnvironment } from "./environment.ts";

test("credential values and implicit compiler flags are not forwarded to public checks", () => {
  vi.stubEnv("GITHUB_TOKEN", "credential");
  vi.stubEnv("NUGET_AUTH_TOKEN", "credential");
  vi.stubEnv("RUSTFLAGS", "--cfg unchecked");
  vi.stubEnv("RUST_CONTRACT_FETCH", "1");
  const env = verificationEnvironment();
  vi.unstubAllEnvs();
  expect([env.GITHUB_TOKEN, env.NUGET_AUTH_TOKEN, env.RUSTFLAGS, env.RUST_CONTRACT_FETCH]).toEqual([
    undefined,
    undefined,
    undefined,
    "0",
  ]);
});
