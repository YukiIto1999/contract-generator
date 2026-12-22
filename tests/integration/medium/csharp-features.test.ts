import { expect } from "vite-plus/test";
import { observeCodecCases } from "./csharp-codec-observation.js";
import { featuresSource } from "./csharp-contract.js";
import { featuresCodecCases } from "./csharp-features-cases.js";
import {
  expectBytesRoundTrip,
  expectFormRoundTrip,
  expectParameterMapping,
  expectSameStatusSelection,
} from "./csharp-features-loopback.js";
import {
  expectOrdinaryValuesOnTheConfiguredOrigin,
  expectRedirectsNeverReachAnotherOrigin,
  expectSameOriginRedirectNotFollowed,
  expectUnsafeValuesNeverSent,
} from "./csharp-features-wire.js";
import {
  chooseResponses,
  downloadResponses,
  pingResponses,
  type Response,
} from "./csharp-features-client-cases.js";
import { providerScenarios } from "./csharp-features-provider-cases.js";
import { httpResponse, PeerPool } from "./csharp-peers.js";
import { runDriver } from "./csharp-process.js";
import { nativeTest, useContract } from "./csharp-suite.js";
import { buildCSharpProject, generatedDiagnostics } from "./csharp-toolchain.js";

/** Raw peers that serve the hand-written responses */
const peers = new PeerPool();
/** Features contract with its driver */
const features = useContract(featuresSource, "Features", ["FeaturesDriver.csproj"], () =>
  peers.close(),
);

/** Client observations of hand-written responses
 * @param operation - Client operation name
 * @param responses - Scenarios with their expectations
 */
async function expectResponses(operation: string, responses: readonly Response[]): Promise<void> {
  const requests = [];
  for (const [, response] of responses)
    requests.push({ operation, url: await peers.origin(response) });
  const observations = await runDriver(features.driver("FeaturesDriver"), requests);
  responses.forEach(([name, , expected], index) =>
    expect(observations[index], name).toMatchObject(expected),
  );
}

nativeTest(
  "compiles the types, provider and client units without a compiler diagnostic of their own",
  () => {
    expect(
      generatedDiagnostics(features.build("FeaturesDriver.csproj")).map(
        (diagnostic) => diagnostic.text,
      ),
    ).toEqual([]);
  },
);

nativeTest(
  "keeps an inherited role and rejects its use as an unrelated role with CS0029 only (G1)",
  () => {
    const accepted = buildCSharpProject(features.fixture(), "RoleProbe.csproj", {
      Probe: "FeatureInheritedRoleAccepted",
    });
    expect([accepted.status, accepted.diagnostics], accepted.output).toEqual([0, []]);
    const rejected = buildCSharpProject(features.fixture(), "RoleProbe.csproj", {
      Probe: "FeatureRejectInheritedAsOther",
    });
    expect(rejected.status, rejected.output).not.toBe(0);
    expect(
      rejected.diagnostics.map((d) => `${d.severity} ${d.code}`),
      rejected.output,
    ).toEqual(["error CS0029"]);
    expect(rejected.diagnostics[0]!.text).toContain(
      "'Features.CustomerRole' to 'Features.OtherCustomer'",
    );
  },
);

nativeTest(
  "preserves exact numbers, applies temporal, mixed-kind and merge rules, keeps per-binding encodings and stops every decoded document at the depth limit (G3 G5 G6 G28)",
  async () => {
    expect(
      (await observeCodecCases(features.driver("FeaturesDriver"), featuresCodecCases())).length,
    ).toBeGreaterThan(0);
  },
);

nativeTest(
  "selects same-status results by the declared header and a declared 503 rejection by its body",
  () => expectSameStatusSelection(features.driver("FeaturesDriver")),
);
nativeTest(
  "maps path, query, header and body parameters and leaves the default to the provider (G7)",
  () => expectParameterMapping(features.driver("FeaturesDriver")),
);
nativeTest(
  "carries bytes unchanged in both directions and keeps an empty body distinct from an absent one (G8)",
  () => expectBytesRoundTrip(features.driver("FeaturesDriver")),
);
nativeTest(
  "sends a multipart form, including JSON parts nested past the reader's default depth, that a standard reader and the generated provider recover (G28)",
  () => expectFormRoundTrip(features.driver("FeaturesDriver")),
);

nativeTest(
  "sends ordinary path and header values to the configured origin exactly and keeps a horizontal tab (G20)",
  () => expectOrdinaryValuesOnTheConfiguredOrigin(features.driver("FeaturesDriver"), peers),
);
nativeTest(
  "returns an empty or dot path value and a framing header value as a communication failure before any send (G20)",
  () => expectUnsafeValuesNeverSent(features.driver("FeaturesDriver"), peers),
);
nativeTest(
  "never carries a request to another origin through a redirect and reports the redirect as a defect (G20)",
  () => expectRedirectsNeverReachAnotherOrigin(features.driver("FeaturesDriver"), peers),
);
nativeTest("does not follow a redirect to the same origin and reports it as a defect (G20)", () =>
  expectSameOriginRedirectNotFollowed(features.driver("FeaturesDriver"), peers),
);

nativeTest(
  "completes provider requests, defaults at every depth and merged bodies through every provider entry (G7 G8)",
  async () => {
    const scenarios = providerScenarios();
    const observations = await runDriver(
      features.driver("FeaturesDriver"),
      scenarios.map(([, request]) => request),
    );
    scenarios.forEach(([name, , expected], index) =>
      expect(observations[index], name).toMatchObject(expected),
    );
  },
);

nativeTest(
  "separates declared results, declared rejections, defects and communication failures by selector (G8 G9)",
  () => expectResponses("choose", chooseResponses()),
);

nativeTest("matches a bodyless result only to a response with no body and no media type (G8)", () =>
  expectResponses("ping", pingResponses()),
);

nativeTest(
  "records unknown members of an accepted result and refuses, without sending, a write-back rebuilt from it",
  async () => {
    const ahead = await peers.start(
      httpResponse(
        200,
        { "Content-Type": "application/json" },
        '{"latest":{"value":"v","added":1}}',
      ),
    );
    const [sent, refused] = await runDriver(features.driver("FeaturesDriver"), [
      { operation: "writeBack" },
      { operation: "writeBack", url: ahead.origin },
    ]);
    expect(sent).toMatchObject({
      read: { exit: "succeeded" },
      write: { exit: "succeeded" },
      recorded: [],
      handlerSaw: { id: "one", label: "label" },
    });
    expect(refused).toMatchObject({
      read: { exit: "succeeded" },
      write: { exit: "transport", reason: "write-back-refused" },
    });
    expect(refused?.recorded).toEqual([
      { operation: "summary", members: [{ path: "/latest", key: "added" }] },
    ]);
    expect(ahead.requests).toHaveLength(1);
  },
);

nativeTest(
  "returns cancellation, without recording, when the caller cancels before a normal response arrives",
  async () => {
    const observations = await runDriver(
      features.driver("FeaturesDriver"),
      ["http", "ipc"].map((binding) => ({
        operation: "canceledReceipt",
        binding,
        url: "http://late.invalid/",
        body: '{"value":"v","added":1}',
      })),
    );
    expect(observations).toEqual([
      { exit: "canceled", recorded: [] },
      { exit: "canceled", recorded: [] },
    ]);
  },
);

nativeTest(
  "keeps a host recorder's I/O exception a defect rather than a communication failure",
  async () => {
    const ahead = await peers.start(
      httpResponse(
        200,
        { "Content-Type": "application/json" },
        '{"latest":{"value":"v","added":1}}',
      ),
    );
    const [observation] = await runDriver(features.driver("FeaturesDriver"), [
      { operation: "failingRecorder", url: ahead.origin },
    ]);
    expect(observation).toEqual({ exit: "defected", defect: "IOException" });
  },
);

nativeTest("answers a bodyless result without a media type and without a body", async () => {
  const [observation] = await runDriver(features.driver("FeaturesDriver"), [
    { operation: "provider", method: "GET", target: "/ping" },
  ]);
  expect(observation).toMatchObject({
    exit: "responded",
    status: 200,
    contentType: null,
    bodyBase64: "",
  });
});

nativeTest(
  "streams a large provider file to the client unread until the caller reads it, with its attachment filename (G24)",
  async () => {
    const size = 64 * 1024 * 1024;
    const [large, ascii, unicode, missing] = await runDriver(features.driver("FeaturesDriver"), [
      { operation: "download", name: "report.pdf", size },
      { operation: "download", name: "a.pdf", size: 3 },
      { operation: "download", name: "r\u00e9sum\u00e9 1.pdf", size: 3 },
      { operation: "download", scenario: "missing" },
    ]);
    expect(large).toMatchObject({
      exit: "succeeded",
      case: "File",
      contentType: "application/pdf",
      fileName: "report.pdf",
      producedBeforeRead: 0,
      received: size,
      intact: true,
    });
    expect(large!.allocated as number).toBeLessThan(size / 8);
    expect(ascii).toMatchObject({ fileName: "a.pdf", received: 3, intact: true });
    expect(ascii!.disposition).toMatch(
      /^attachment; filename="a\.pdf"; filename\*=utf-8''a\.pdf$/i,
    );
    expect(unicode).toMatchObject({ fileName: "r\u00e9sum\u00e9 1.pdf", received: 3 });
    expect(unicode!.disposition).toMatch(
      /^attachment; filename\*=utf-8''r%C3%A9sum%C3%A9%201\.pdf$/i,
    );
    expect(missing).toMatchObject({ exit: "succeeded", case: "Missing" });
  },
);

nativeTest(
  "selects a streamed file by its media range and reads its filename from a raw peer (G24)",
  () => expectResponses("download", downloadResponses()),
);
