import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";
import { rustConstantsFiles } from "../../fixtures/rust/materialize.js";
import { constantsNamespace, constantsSource, expectedObservation } from "./constants-expected.js";
import { decode } from "./rust/drivers.js";
import {
  cleanCargo,
  dispose,
  fetchDependencies,
  modelFrom,
  rustOptions,
  writeCheckout,
  type Checkout,
} from "./rust/native.js";

vi.setConfig({ testTimeout: 600_000, hookTimeout: 3_600_000 });
const prefix = "catalog";
let built: Checkout | undefined;

beforeAll(async () => {
  const model = await modelFrom(
    constantsSource,
    constantsNamespace,
    await readFile(constantsSource, "utf8"),
  );
  built = await writeCheckout(
    prefix,
    rustConstantsFiles(model, rustOptions(constantsNamespace, prefix)),
  );
  fetchDependencies(built, ["rust/Cargo.toml", "rust/fixture-codec/Cargo.toml"]);
  cleanCargo(built, "build", [
    "--manifest-path",
    "rust/Cargo.toml",
    "--package",
    `${prefix}-types`,
  ]);
  cleanCargo(built, "build", ["--manifest-path", "rust/fixture-codec/Cargo.toml", "--all-targets"]);
});
afterAll(async () => {
  await dispose(built);
});

test("publishes each @constant model as its declared value and each enumeration's members in declaration order", () => {
  if (built === undefined) throw new Error("the catalog crates have not been built");
  const observation = decode(
    { codec: join(built.target, "debug/codec"), root: built.root },
    "constants",
    "",
  );
  expect(observation).toEqual(expectedObservation);
});
