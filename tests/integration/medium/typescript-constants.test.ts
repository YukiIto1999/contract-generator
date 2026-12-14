import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, expect, test } from "vite-plus/test";
import { renderTypeScript } from "../../../src/targets/typescript/render-typescript.js";
import { constantsNamespace, constantsSource, expectedObservation } from "./constants-expected.js";
import { cleanup, modelFrom, options, standaloneProject } from "./typescript-harness.js";

const run = promisify(execFile);

/** Time to generate, type-check and run the consumer project */
const projectTimeout = 180_000;

afterAll(cleanup);

test(
  "publishes each @constant model as its declared value and each enumeration's members in declaration order",
  async () => {
    const generated = renderTypeScript(
      await modelFrom(constantsSource, constantsNamespace),
      options,
    );
    if (generated.isErr()) throw new Error(JSON.stringify(generated.error));
    const root = await standaloneProject(
      ".typescript-constants-",
      generated.value.filter((file) => file.path === "typescript/contract.ts"),
      ["constants-consumer.ts"],
    );
    const { stdout } = await run(process.execPath, [join(root, "dist/constants-consumer.js")]);
    expect(JSON.parse(stdout)).toEqual(expectedObservation);
  },
  projectTimeout,
);
