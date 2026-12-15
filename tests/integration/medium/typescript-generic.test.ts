import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";
import type { ContractModel } from "../../../src/model/contract-model.js";
import { renderCSharp } from "../../../src/targets/csharp/render-csharp.js";
import { renderRust } from "../../../src/targets/rust/render-rust.js";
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

/** Checks the generic consumer program reports */
const genericChecks = [
  "named-page-codec-decodes-pages-that-the-generic-shape-reads",
  "named-page-codec-rejects-an-item-outside-the-contract",
  "branded-identity-is-built-only-through-its-validating-factory",
] as const;

/** Paged contract compiled once */
let model: Promise<ContractModel> | undefined;
/** Result lines of the generic consumer program */
let report: Promise<ReadonlyMap<string, CheckLine>> | undefined;

/**
 * Paged contract with a generic, friendly-named page template
 * @returns Normalized contract
 */
function pagedModel(): Promise<ContractModel> {
  return (model ??= modelFrom("tests/fixtures/typescript/generic.tsp", "Generic"));
}

/**
 * Result lines of the consumer program after its project type-checked
 * @returns Reported checks by name
 * @throws {@link Error} Model that the target rejects
 */
function genericLines(): Promise<ReadonlyMap<string, CheckLine>> {
  return (report ??= pagedModel().then(async (contract) => {
    const generated = renderTypeScript(contract, options);
    if (generated.isErr()) throw new Error(JSON.stringify(generated.error));
    const root = await standaloneProject(
      ".typescript-generic-",
      generated.value.filter((file) => file.path === "typescript/contract.ts"),
      ["check.ts", "generic-consumer.ts"],
    );
    return reportedChecks(join(root, "dist/generic-consumer.js"), []);
  }));
}

afterAll(cleanup);

test.each(genericChecks)(
  "generic consumer: %s",
  async (name) => {
    const reported = (await genericLines()).get(name);
    expect(reported, "the generic consumer program reported the check").toBeDefined();
    expect(reported?.detail).toBeUndefined();
    expect(reported?.passed).toBe(true);
  },
  projectTimeout,
);

test(
  "the generic consumer program reports exactly the expected checks",
  async () => {
    expect([...(await genericLines()).keys()].sort()).toEqual([...genericChecks].sort());
  },
  projectTimeout,
);

test("C# and Rust declare each page under its friendly name", async () => {
  const contract = await pagedModel();
  const sources = [renderCSharp(contract, options), renderRust(contract, options)].map((result) =>
    result
      .unwrap()
      .map((file) => file.content)
      .join("\n"),
  );
  for (const source of sources) {
    expect(source).toMatch(/\bItemPage\b/);
    expect(source).toMatch(/\bOtherPage\b/);
    expect(source).not.toMatch(/PageGeneric/);
  }
});
