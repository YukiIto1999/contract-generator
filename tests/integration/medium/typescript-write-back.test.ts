import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";
import { renderTypeScript } from "../../../src/targets/typescript/render-typescript.js";
import {
  cleanup,
  modelFrom,
  options,
  reportedChecks,
  standaloneProject,
  type CheckLine,
} from "./typescript-harness.js";

/** Time to generate, type-check and run one consumer project */
const projectTimeout = 180_000;

/** Checks the write-back consumer program reports */
const writeBackChecks = [
  "write-back-is-sent-when-its-source-carried-only-known-members",
  "unknown-members-of-an-accepted-result-are-recorded-without-their-values",
  "write-back-is-refused-unsent-after-its-source-carried-an-unknown-member",
  "aborted-write-back-observes-the-cancellation-rather-than-the-refusal",
] as const;

/** Result lines of the write-back consumer program */
let report: Promise<ReadonlyMap<string, CheckLine>> | undefined;

/**
 * Result lines of the consumer program after its project type-checked
 * @returns Reported checks by name
 * @throws {@link Error} Model that the target rejects
 */
function writeBackLines(): Promise<ReadonlyMap<string, CheckLine>> {
  return (report ??= modelFrom("tests/fixtures/typescript/write-back.tsp", "WriteBack").then(
    async (contract) => {
      const generated = renderTypeScript(contract, options);
      if (generated.isErr()) throw new Error(JSON.stringify(generated.error));
      const root = await standaloneProject(
        ".typescript-write-back-",
        generated.value.filter((file) =>
          ["typescript/contract.ts", "typescript/client.ts"].includes(file.path),
        ),
        ["check.ts", "effect.ts", "write-back-consumer.ts"],
      );
      return reportedChecks(join(root, "dist/write-back-consumer.js"), []);
    },
  ));
}

afterAll(cleanup);

test.each(writeBackChecks)(
  "write-back consumer: %s",
  async (name) => {
    const reported = (await writeBackLines()).get(name);
    expect(reported, "the write-back consumer program reported the check").toBeDefined();
    expect(reported?.detail).toBeUndefined();
    expect(reported?.passed).toBe(true);
  },
  projectTimeout,
);

test(
  "the write-back consumer program reports exactly the expected checks",
  async () => {
    expect([...(await writeBackLines()).keys()].sort()).toEqual([...writeBackChecks].sort());
  },
  projectTimeout,
);
