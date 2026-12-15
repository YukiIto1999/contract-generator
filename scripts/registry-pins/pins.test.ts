import { expect, test } from "vite-plus/test";
import { rustDependencies, rustManifests } from "../../src/targets/rust/dependencies.ts";
import { typescriptRuntimePackages } from "../../src/targets/typescript/runtime-packages.ts";
import { serializeReceipt } from "../native-fixtures/package-audit.ts";
import { cratePins, npmPins, nugetPins } from "./pins.ts";

test("every exact dependency of the generated Cargo manifests is a pin, once", () => {
  const pins = cratePins(rustManifests("sample"));
  expect(pins.map((pin) => pin.version).sort()).toEqual(Object.values(rustDependencies).sort());
  expect(pins).toContainEqual({
    registry: "crates.io",
    name: "serde",
    version: rustDependencies.serde,
  });
  expect(pins).toContainEqual({
    registry: "crates.io",
    name: "reqwest",
    version: rustDependencies.reqwest,
  });
  expect(pins.some((pin) => pin.name.startsWith("sample-"))).toBe(false);
});

test("runtime packages take their versions from either dependency field of the manifest", () => {
  const manifest = JSON.stringify({
    dependencies: { "ts-results-es": "7.1.0", "lossless-json": "4.3.3", re2js: "2.10.0" },
    devDependencies: { "@scure/base": "2.4.0", "@streamparser/json": "0.0.26" },
  });
  const pins = npmPins(manifest, typescriptRuntimePackages);
  expect(pins.unwrap().map((pin) => `${pin.name}@${pin.version}`)).toEqual([
    "ts-results-es@7.1.0",
    "lossless-json@4.3.3",
    "@scure/base@2.4.0",
    "@streamparser/json@0.0.26",
    "re2js@2.10.0",
  ]);
});

test("a runtime package that the manifest does not declare is reported, not skipped", () => {
  const pins = npmPins(JSON.stringify({ dependencies: { re2js: "2.10.0" } }), [
    "re2js",
    "lossless-json",
  ]);
  expect(pins.isErr() && pins.error).toBe("package.json declares no version of lossless-json");
});

test("every package of the native audit receipt is a NuGet pin", () => {
  const receipt = serializeReceipt(
    [
      ["System.Memory/4.5.5", "a"],
      ["SonarAnalyzer.CSharp/10.30.0.144632", "b"],
    ],
    new Date(0),
  );
  expect(nugetPins(receipt).unwrap()).toEqual([
    { registry: "NuGet", name: "SonarAnalyzer.CSharp", version: "10.30.0.144632" },
    { registry: "NuGet", name: "System.Memory", version: "4.5.5" },
  ]);
});

test("a receipt that the audit did not write names no pins", () => {
  expect(nugetPins("{}").isErr()).toBe(true);
});
