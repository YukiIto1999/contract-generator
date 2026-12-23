import { expect } from "vite-plus/test";
import { nestText } from "./csharp-features-form-cases.js";
import { essence, runDriver } from "./csharp-process.js";

/** Recorded generated-client request and generated-provider response of one in-memory loopback exchange */
interface Wire {
  /** Request as the generated client sent it */
  readonly request: {
    readonly method: string;
    readonly target: string;
    readonly token?: string;
    readonly contentType: string | null;
    readonly bodyBase64: string;
  };
  /** Response as the generated provider produced it */
  readonly response: {
    readonly status: number;
    readonly xcase?: string;
    readonly contentType: string | null;
    readonly bodyBase64: string;
  };
}

/** UTF-8 text of a base64 observation
 * @param encoded - Base64 bytes
 * @returns Decoded text
 */
export function utf8(encoded: unknown): string {
  return Buffer.from(String(encoded), "base64").toString("utf8");
}

/** Wire record of an observation
 * @param observation - Driver observation of a loopback operation
 * @returns Recorded exchange
 */
function wireOf(observation: Record<string, unknown> | undefined): Wire {
  return observation!.wire as Wire;
}

/** One loopback choose scenario: name, expected observation, status, selector and body */
type ChooseScenario = readonly [
  string,
  Record<string, unknown>,
  number,
  string | undefined,
  string,
];

/** Same-status results selected by header and a declared 503 rejection selected by body
 * @param driver - Built FeaturesDriver.dll path
 */
export async function expectSameStatusSelection(driver: string): Promise<void> {
  const scenarios: readonly ChooseScenario[] = [
    ["first", { exit: "succeeded", case: "First", value: "one" }, 201, "first", '{"value":"one"}'],
    [
      "second",
      { exit: "succeeded", case: "Second", value: "two" },
      201,
      "second",
      '{"value":"two"}',
    ],
    ["nil", { exit: "succeeded", case: "Nil", value: null }, 202, undefined, "null"],
    ["done", { exit: "succeeded", case: "Done" }, 204, undefined, ""],
    ["refused", { exit: "declared", reason: "blocked" }, 503, undefined, '{"reason":"blocked"}'],
  ];
  const observations = await runDriver(
    driver,
    scenarios.map(([scenario]) => ({ operation: "choose", scenario })),
  );
  scenarios.forEach(([scenario, expected, status, selector, body], index) => {
    const { request, response } = wireOf(observations[index]);
    expect(observations[index], scenario).toMatchObject(expected);
    expect(
      [request.method, request.target, response.status, response.xcase, utf8(response.bodyBase64)],
      scenario,
    ).toEqual(["GET", "/choose", status, selector, body]);
    expect(essence(response.contentType ?? undefined), scenario).toBe(
      status === 204 ? "" : "application/json",
    );
  });
}

/** Path, query, header and body placement with the default left to the provider
 * @param driver - Built FeaturesDriver.dll path
 */
export async function expectParameterMapping(driver: string): Promise<void> {
  const [explicit, defaulted, nullBody] = await runDriver(driver, [
    { operation: "route", pathId: "a/b c", token: "tok", input: { value: "v" } },
    { operation: "route", pathId: "p", token: "tok", search: "x y&z=1" },
    { operation: "route", pathId: "p", token: "tok", input: null },
  ]);
  const sent = [explicit, defaulted, nullBody].map(wireOf);
  expect(
    sent.map((wire) => [wire.request.method, wire.request.target, wire.request.token]),
  ).toEqual([
    ["POST", "/route/a%2Fb%20c", "tok"],
    ["POST", "/route/p?q=x%20y%26z%3D1", "tok"],
    ["POST", "/route/p", "tok"],
  ]);
  expect([
    utf8(sent[0]!.request.bodyBase64),
    essence(sent[0]!.request.contentType ?? undefined),
  ]).toEqual(['{"value":"v"}', "application/json"]);
  expect([utf8(sent[1]!.request.bodyBase64), sent[1]!.request.contentType]).toEqual(["", null]);
  expect(utf8(sent[2]!.request.bodyBase64)).toBe("null");
  expect(explicit!.handlerSaw).toEqual({
    pathId: "a/b c",
    token: "tok",
    search: "default",
    input: "v",
  });
  expect(defaulted!.handlerSaw).toEqual({
    pathId: "p",
    token: "tok",
    search: "x y&z=1",
    input: "absent",
  });
  expect(nullBody!.handlerSaw).toEqual({
    pathId: "p",
    token: "tok",
    search: "default",
    input: null,
  });
  for (const observation of [explicit, defaulted, nullBody])
    expect(observation).toMatchObject({ exit: "succeeded", case: "Matched", value: "matched" });
}

/** Bytes carried unchanged in both directions with an empty body distinct from an absent one
 * @param driver - Built FeaturesDriver.dll path
 */
export async function expectBytesRoundTrip(driver: string): Promise<void> {
  const [bytes, empty, image] = await runDriver(driver, [
    { operation: "upload", bytes: "AP8=" },
    { operation: "upload", bytes: "" },
    { operation: "image" },
  ]);
  const sent = [bytes, empty].map(wireOf);
  expect(
    sent.map((wire) => [wire.request.bodyBase64, essence(wire.request.contentType ?? undefined)]),
  ).toEqual([
    ["AP8=", "application/octet-stream"],
    ["", "application/octet-stream"],
  ]);
  expect([bytes!.handlerSaw, empty!.handlerSaw]).toEqual([{ bytes: "AP8=" }, { bytes: "" }]);
  const served = wireOf(image);
  expect([
    image!.bytes,
    served.response.bodyBase64,
    essence(served.response.contentType ?? undefined),
  ]).toEqual(["iVBORw==", "iVBORw==", "image/png"]);
}

/** multipart/form-data sent by the generated client, recovered by a standard form reader and accepted by the generated provider */
export async function expectFormRoundTrip(driver: string): Promise<void> {
  const input = {
    title: "a\u00e9 b",
    count: 7,
    labels: ["x"],
    cover: { contentType: "image/png", filename: "c.png", contents: "AP8=" },
    pages: [{ contentType: "text/plain", contents: "" }],
  };
  const [filed] = await runDriver(driver, [{ operation: "form", input }]);
  expect(filed).toMatchObject({ exit: "succeeded", case: "Filed", value: "filed" });
  expect(filed!.handlerSaw).toEqual(input);
  const { request } = wireOf(filed);
  expect(request.contentType ?? "").toMatch(/^multipart\/form-data; boundary=/);
  const body = Buffer.from(request.bodyBase64, "base64");
  const parts = await new Response(new Uint8Array(body), {
    headers: { "content-type": request.contentType! },
  }).formData();
  expect([parts.get("title"), parts.get("count"), parts.get("labels")]).toEqual([
    "a\u00e9 b",
    "7",
    '["x"]',
  ]);
  const cover = parts.get("cover") as File;
  expect([cover.type, cover.name, [...new Uint8Array(await cover.arrayBuffer())]]).toEqual([
    "image/png",
    "c.png",
    [0, 255],
  ]);
  expect(body.toString("latin1")).toContain(
    'Content-Disposition: form-data; name="pages"\r\nContent-Type: text/plain\r\n\r\n\r\n--',
  );
  await expectDeepFormRoundTrip(driver, input);
}

/** JSON parts at and one past the standard reader's default depth of 64, sent and accepted under the declared limit of 100
 * @param driver - Built FeaturesDriver.dll path
 * @param input - Accepted form input without a nest part
 */
async function expectDeepFormRoundTrip(
  driver: string,
  input: Record<string, unknown>,
): Promise<void> {
  const inputs = [64, 65].map((depth) => ({
    ...input,
    nest: JSON.parse(nestText(depth)) as unknown,
  }));
  const observations = await runDriver(
    driver,
    inputs.map((deep) => ({ operation: "form", input: deep })),
  );
  for (const [index, deep] of inputs.entries()) {
    const filed = observations[index];
    expect(filed).toMatchObject({ exit: "succeeded", case: "Filed", value: "filed" });
    expect(filed!.handlerSaw).toEqual(deep);
    const { request } = wireOf(filed);
    const parts = await new Response(new Uint8Array(Buffer.from(request.bodyBase64, "base64")), {
      headers: { "content-type": request.contentType! },
    }).formData();
    expect(JSON.parse(parts.get("nest") as string)).toEqual(deep.nest);
  }
}
