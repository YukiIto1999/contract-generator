import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";
import { provider } from "./rust/drivers.js";
import { build, dispose, type Native } from "./rust/native.js";
import { field, stopChildren } from "./rust/protocol.js";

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
  '{"id":1,"counter":1,"weight":1.5,"ratio":0.5,"day":"2024-02-29","time":"12:30:45.5","span":"P1Y","stamp":"2024-02-29T12:30:45Z","flag":true,"mode":"fast","tags":[],"note":null,"fixed":7,"rate":12.50,"big":1}';
/** Handler results; every request here is refused before a handler runs */
const replies = `{"lookup":{"outcome":"Primary","body":${row}},"store":{"outcome":"Stored"},"form":{"outcome":"Filed"},"batch":{"outcome":"Done","body":{"rows":[${row}],"next":null}}}`;

/** Array nesting of the given depth
 * @param depth - Number of nested arrays
 * @returns JSON text nesting exactly that deep
 */
function nestedArrays(depth: number): string {
  return `${"[".repeat(depth)}${"]".repeat(depth)}`;
}

// Within the declared limit of 32 the value is decoded and fails only its declared type at its position
native.each([
  [32, { path: "/limit", rule: "type" }],
  [33, { path: "", rule: "maxDepth" }],
] as const)(
  "decodes a numeric query value nested %i deep against the depth limit (G28)",
  async (depth, violation) => {
    const primary = await provider(built, replies);
    const query = encodeURIComponent(nestedArrays(depth));
    const refused = await fetch(`${primary.origin}/records/alpha?limit=${query}`);
    expect(refused.status).toBe(400);
    expect(field(await refused.json(), "violations")).toEqual([violation]);
  },
);

native.each([
  [32, { path: "/labels/0", rule: "type" }],
  [33, { path: "", rule: "maxDepth" }],
] as const)(
  "decodes a JSON form part nested %i deep against the depth limit (G28)",
  async (depth, violation) => {
    const primary = await provider(built, replies);
    const part = (name: string, value: string, extra = "") =>
      `--b\r\nContent-Disposition: form-data; name="${name}"${extra}\r\n\r\n${value}\r\n`;
    const file = '; filename="f"';
    const body = `${part("title", "T")}${part("count", "7")}${part("labels", nestedArrays(depth))}${part("cover", "c", file)}${part("pages", "p", file)}--b--\r\n`;
    const refused = await fetch(`${primary.origin}/forms/k`, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=b" },
      body,
    });
    expect(refused.status).toBe(400);
    expect(field(await refused.json(), "violations")).toEqual([violation]);
  },
);
