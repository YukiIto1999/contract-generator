import { expect } from "vite-plus/test";
import { constantsNamespace, constantsSource, expectedObservation } from "./constants-expected.js";
import { runDriver } from "./csharp-process.js";
import { nativeTest, useContract } from "./csharp-suite.js";
import { generatedDiagnostics } from "./csharp-toolchain.js";

/** Generated catalog contract and the driver that prints its constants */
const contract = useContract(constantsSource, constantsNamespace, ["ConstantsDriver.csproj"]);

nativeTest("builds the generated constants and the driver without any compiler diagnostic", () => {
  const build = contract.build("ConstantsDriver.csproj");
  expect(build.status, build.output).toBe(0);
  expect(generatedDiagnostics(build), build.output).toEqual([]);
});

nativeTest(
  "publishes each @constant model as its declared value and each enumeration's members in declaration order",
  async () => {
    const [observation] = await runDriver(contract.driver("ConstantsDriver"), [{}]);
    expect(observation).toEqual(expectedObservation);
  },
);
