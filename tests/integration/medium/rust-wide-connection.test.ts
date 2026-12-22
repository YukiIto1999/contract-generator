import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";
import { call, drive, provider } from "./rust/drivers.js";
import { build, dispose, type Native } from "./rust/native.js";
import {
  field,
  header,
  peer,
  received,
  respond,
  stopChildren,
  type Peer,
} from "./rust/protocol.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 1_800_000 });
const native = test;
let built: Native;

beforeAll(async () => {
  built = await build("wide");
});
afterAll(async () => {
  await stopChildren();
  await dispose(built);
});

const row =
  '{"id":9007199254740993,"counter":18446744073709551615,"weight":1.5,"ratio":0.5,"day":"2024-02-29","time":"12:30:45.5","span":"P1Y2M3DT4H5M6.7S","stamp":"2024-02-29T12:30:45.123456789Z","flag":true,"mode":"fast","tags":["a","b"],"note":null,"fixed":7,"rate":12.50,"big":12345678901234567890}';
const json = { "Content-Type": "application/json" };
const replies = (outcome: string): string =>
  `{"lookup":{"outcome":"${outcome}","body":${row}},"store":{"outcome":"Stored"},"form":{"outcome":"Filed"},"batch":{"outcome":"Done","body":{"rows":[${row}],"next":null}}}`;

native(
  "round-trips path, query and header placements over real HTTP with the exact numbers intact",
  async () => {
    const primary = await provider(built, replies("Primary"));
    const parameters = '{"key":"alpha","verbose":true,"limit":5,"traceId":"t-1"}';
    const first = drive(
      built,
      JSON.stringify({ binding: "http", origin: primary.origin, operation: "lookup", parameters }),
    );
    expect(JSON.parse(first.stdout)).toMatchObject({ kind: "success", outcome: "Primary" });
    expect(first.stdout).toContain('"id":9007199254740993');
    const seen = await primary.stderr.find((line) => field(line.json, "accepted") !== undefined);
    expect(seen.json).toEqual({
      operation: "lookup",
      accepted: { key: "alpha", verbose: true, limit: 5, traceId: "t-1" },
    });
  },
);

native(
  "answers with the declared status, media type and selector header of the chosen result",
  async () => {
    const primary = await provider(built, replies("Primary"));
    const replica = await provider(built, replies("Replica"));
    const raw = await fetch(`${primary.origin}/records/alpha?verbose=true&limit=5`, {
      headers: { "X-Trace-Id": "t-2" },
    });
    expect(raw.status).toBe(200);
    expect(raw.headers.get("x-source")).toBe("primary");
    expect(raw.headers.get("content-type")).toBe("application/json");
    expect((await fetch(`${replica.origin}/records/alpha`)).headers.get("x-source")).toBe(
      "replica",
    );
  },
);

native(
  "returns a malformed query parameter to the host as a typed failure with its position",
  async () => {
    const primary = await provider(built, replies("Primary"));
    const malformed = await fetch(`${primary.origin}/records/alpha?limit=abc`);
    expect(malformed.status).toBe(400);
    expect(field(await malformed.json(), "violations")).toEqual([{ path: "/limit", rule: "type" }]);
  },
);

native("returns an unpublished method or route to the host as a typed failure", async () => {
  const primary = await provider(built, replies("Primary"));
  for (const response of [
    await fetch(`${primary.origin}/records/alpha`, { method: "POST" }),
    await fetch(`${primary.origin}/records`),
  ]) {
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ failure: "unknownOperation" });
  }
});

native("receives a raw binary request body with its path placement intact", async () => {
  const primary = await provider(built, replies("Primary"));
  const stored = await fetch(`${primary.origin}/uploads/k`, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream" },
    body: new Uint8Array([0, 255, 128]),
  });
  expect(stored.status).toBe(204);
  expect(stored.headers.get("content-type")).toBeNull();
  expect(await stored.text()).toBe("");
  expect(
    await primary.stderr.find((line) => field(line.json, "operation") === "store"),
  ).toMatchObject({ json: { accepted: { key: "k", data: "AP+A" } } });
});

const [binary, jsonType] = ["application/octet-stream", "application/json"];
native.each([
  ["a raw binary request one byte past its body limit", "PUT", "/uploads/k", binary, "maxBytes"],
  ["a raw binary request carrying another media type", "PUT", "/uploads/k", jsonType, "type"],
  ["a JSON body nested past the declared depth limit", "POST", "/batch", jsonType, "maxDepth"],
  ["a JSON body without a non-defaulted member", "POST", "/batch", jsonType, "required"],
] as const)("rejects %s", async (_name, method, route, type, rule) => {
  const primary = await provider(built, replies("Primary"));
  const nested = `,"extra":${"[".repeat(32)}${"]".repeat(32)}`;
  const body = {
    maxBytes: new Uint8Array([0, 255, 128, 1]),
    type: "[]",
    maxDepth: `{"rows":[${row}],"mode":"fast","note":null${nested}}`,
    required: `{"rows":[${row}],"note":null}`,
  }[rule];
  const refused = await fetch(`${primary.origin}${route}`, {
    method,
    headers: { "content-type": type },
    body,
  });
  expect(refused.status).toBe(400);
  const path = rule === "required" ? "/mode" : "";
  expect(field(await refused.json(), "violations")).toEqual([{ path, rule }]);
});

native("receives a browser multipart form with text, JSON and file parts", async () => {
  const primary = await provider(built, replies("Primary"));
  const form = new FormData();
  form.append("title", "a\u00e9 b");
  form.append("count", "7");
  form.append("labels", new Blob(['["x","y"]'], { type: "application/json" }));
  form.append("cover", new Blob([new Uint8Array([0, 255])], { type: "image/png" }), "c.png");
  form.append("pages", new Blob(["--x"]), "p.txt");
  form.append("pages", new Blob([new Uint8Array([1])], { type: "application/octet-stream" }), "q");
  const filed = await fetch(`${primary.origin}/forms/k`, { method: "POST", body: form });
  expect(filed.status).toBe(204);
  expect(
    await primary.stderr.find((line) => field(line.json, "operation") === "form"),
  ).toMatchObject({
    json: {
      accepted: {
        key: "k",
        title: "a\u00e9 b",
        count: 7,
        labels: ["x", "y"],
        cover: { contentType: "image/png", filename: "c.png", contents: "AP8=" },
        pages: [
          { contentType: "application/octet-stream", filename: "p.txt", contents: "LS14" },
          { contentType: "application/octet-stream", filename: "q", contents: "AQ==" },
        ],
      },
    },
  });
});

native("rejects a multipart form without a boundary or with a duplicated part", async () => {
  const primary = await provider(built, replies("Primary"));
  const part = (name: string, value: string, extra = "") =>
    `--b\r\nContent-Disposition: form-data; name="${name}"${extra}\r\n\r\n${value}\r\n`;
  const title = part("title", "T");
  const file = '; filename="f"';
  const complete = `${title}${part("count", "7")}${part("labels", "[]")}${part("cover", "c", file)}${part("pages", "p", file)}`;
  for (const [contentType, body, status] of [
    ["multipart/form-data; boundary=b", `${complete}--b--\r\n`, 204],
    ["multipart/form-data", `${complete}--b--\r\n`, 400],
    ["multipart/form-data; boundary=b", `${complete}${title}--b--\r\n`, 400],
  ] as const) {
    const answered = await fetch(`${primary.origin}/forms/k`, {
      method: "POST",
      headers: { "content-type": contentType },
      body,
    });
    expect(answered.status, `${contentType} ${body.length}`).toBe(status);
  }
});

native("sends a multipart form whose parts a standard reader recovers", async () => {
  const filed = await peer(built.base, respond(204, {}));
  const result = call(built, {
    binding: "http",
    origin: filed.origin,
    operation: "form",
    parameters:
      '{"key":"k","title":"a\u00e9 b","count":7,"labels":["x"],"cover":{"contentType":"image/png","filename":"c.png","contents":"AP8="},"pages":[{"contentType":"text/plain","contents":""}]}',
  });
  expect(result).toMatchObject({ kind: "success", outcome: "Filed" });
  const sent = await received(filed);
  expect(sent.head[0]).toBe("POST /forms/k HTTP/1.1");
  const contentType = header(sent.head, "content-type") ?? "";
  expect(contentType).toMatch(/^multipart\/form-data; boundary=/);
  const parts = await new Response(new Uint8Array(sent.body), {
    headers: { "content-type": contentType },
  }).formData();
  expect(parts.get("title")).toBe("a\u00e9 b");
  expect(parts.get("count")).toBe("7");
  expect(parts.get("labels")).toBe('["x"]');
  const cover = parts.get("cover") as File;
  expect([cover.type, cover.name, [...new Uint8Array(await cover.arrayBuffer())]]).toEqual([
    "image/png",
    "c.png",
    [0, 255],
  ]);
  expect(sent.body.toString("latin1")).toContain(
    'Content-Disposition: form-data; name="pages"\r\nContent-Type: text/plain\r\n\r\n\r\n--',
  );
});

native(
  "sends percent-encoded path, query and header placements on the real HTTP request",
  async () => {
    const looked = await peer(built.base, respond(200, { ...json, "X-Source": "primary" }, row));
    call(built, {
      binding: "http",
      origin: looked.origin,
      operation: "lookup",
      parameters: '{"key":"a/b c","verbose":true,"limit":5,"traceId":"t-1"}',
    });
    const lookup = await received(looked);
    const url = new URL(lookup.head[0]?.split(" ")[1] ?? "", "http://peer");
    expect(url.pathname).toBe("/records/a%2Fb%20c");
    expect([...url.searchParams.keys()].sort()).toEqual(["limit", "verbose"]);
    expect(header(lookup.head, "x-trace-id")).toBe("t-1");
    expect(header(lookup.head, "content-type")).toBeUndefined();
    expect(lookup.body.length).toBe(0);
  },
);

native("omits unplaced optional parameters and sends a raw binary body unchanged", async () => {
  const omitted = await peer(built.base, respond(200, { ...json, "x-source": "replica" }, row));
  call(built, {
    binding: "http",
    origin: omitted.origin,
    operation: "lookup",
    parameters: '{"key":"k"}',
  });
  const bare = await received(omitted);
  expect(bare.head[0]).toBe("GET /records/k HTTP/1.1");
  expect(header(bare.head, "x-trace-id")).toBeUndefined();
  const uploaded = await peer(built.base, respond(204, {}));
  call(built, {
    binding: "http",
    origin: uploaded.origin,
    operation: "store",
    parameters: '{"key":"k","data":"AP+A"}',
  });
  const upload = await received(uploaded);
  expect(header(upload.head, "content-type")).toBe("application/octet-stream");
  expect([...upload.body]).toEqual([0, 255, 128]);
});

/** Connections that a raw peer accepted so far
 * @param observed - Running raw peer
 * @returns Number of accepted connections
 */
function connections(observed: Peer): number {
  return observed.stdout.lines.filter((line) => field(line.json, "connection") !== undefined)
    .length;
}

/** Raw binary upload over real HTTP
 * @param origin - Service origin
 * @returns Driver observation
 */
function uploadTo(origin: string): Record<string, unknown> {
  return call(built, {
    binding: "http",
    origin,
    operation: "store",
    parameters: '{"key":"k","data":"AP+A"}',
  });
}

native(
  "never lets a redirect carry the request to another origin and reports it as a contract defect",
  async () => {
    for (const status of [302, 307]) {
      const target = await peer(built.base, respond(204, {}));
      const location = `${target.origin}/leak`;
      const source = await peer(built.base, respond(status, { Location: location }));
      const result = uploadTo(source.origin);
      expect(connections(target), `status ${status} reached the other origin`).toBe(0);
      expect(connections(source), `status ${status}`).toBe(1);
      expect(result, `status ${status}`).toEqual({ kind: "defect" });
    }
  },
);

native(
  "does not follow a redirect to the same origin and reports it as a contract defect",
  async () => {
    const origin = await peer(built.base, respond(307, { Location: "/elsewhere" }));
    const result = uploadTo(origin.origin);
    expect(connections(origin)).toBe(1);
    expect(result).toEqual({ kind: "defect" });
  },
);
