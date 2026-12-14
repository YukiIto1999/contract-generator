import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";
import { rustNamesFiles } from "../../fixtures/rust/materialize.js";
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
const native = test;
const prefix = "names";
let built: Checkout | undefined;

/** Each wire value with the case of the generated Rust type that accepts it */
const cases = [
  {
    type: "Violation",
    payload: '{"code":"R1","severity":"error","message":"breach"}',
    case: "names_types::Violation",
  },
  { type: "AuditOperator", payload: '{"kind":"person","id":"p1"}', case: "Person" },
  { type: "AuditOperator", payload: '{"kind":"system","component":"ocr"}', case: "System" },
  { type: "AggregateRef", payload: '{"kind":"document","id":"d1"}', case: "Document" },
  { type: "AggregateRef", payload: '{"kind":"system"}', case: "System" },
  { type: "MatchPolicy", payload: '{"kind":"regex","value":{"text":"^a"}}', case: "Regex" },
  { type: "MatchPolicy", payload: '{"kind":"value","value":{"text":"a"}}', case: "Literal" },
  {
    type: "InboundDocumentOutcome",
    payload:
      '{"kind":"accepted","id":"d1","violations":[{"code":"R1","severity":"warning","message":"late"}]}',
    case: "Accepted",
  },
  {
    type: "InboundDocumentOutcome",
    payload: '{"kind":"duplicate","original":"d0"}',
    case: "Duplicate",
  },
  {
    type: "Handler",
    payload: '{"registeredAt":{"at":"2026-01-01T00:00:00Z"},"id":"h1","state":{"phase":"idle"}}',
    case: "names_types::Handler",
  },
  {
    type: "Result",
    payload: '{"accepted":{"id":"h1"},"violations":[]}',
    case: "names_types::Result",
  },
] as const;

/** Checkout that the suite setup wrote and built
 * @returns Built checkout
 * @throws Error when the setup has not built it
 */
function checkout(): Checkout {
  if (built === undefined) throw new Error("the names crates have not been built");
  return built;
}

/** Codec observation executable of the built checkout
 * @returns Executable and working directory
 */
function codec(): { readonly codec: string; readonly root: string } {
  const { root, target } = checkout();
  return { codec: join(target, "debug/codec"), root };
}

beforeAll(async () => {
  const source = "tests/fixtures/contracts/names.tsp";
  const model = await modelFrom(source, "Names", await readFile(source, "utf8"));
  built = await writeCheckout(prefix, rustNamesFiles(model, rustOptions("Names", prefix)));
  fetchDependencies(built, ["rust/Cargo.toml", "rust/fixture-codec/Cargo.toml"]);
  cleanCargo(built, "build", [
    "--manifest-path",
    "rust/Cargo.toml",
    "--workspace",
    "--all-targets",
  ]);
  cleanCargo(built, "build", ["--manifest-path", "rust/fixture-codec/Cargo.toml", "--all-targets"]);
});
afterAll(async () => {
  await dispose(built);
});

native(
  "accepts each wire tag as the contract spells it into the case its name or friendly name gives",
  () => {
    for (const entry of cases) {
      const observation = decode(codec(), entry.type, entry.payload);
      expect(observation.accepted, entry.payload).toBe(true);
      expect(observation.case, entry.payload).toBe(entry.case);
      expect(JSON.parse(String(observation.encoded)), entry.payload).toEqual(
        JSON.parse(entry.payload),
      );
    }
  },
);

native("rejects the friendly name in place of the wire tag", () => {
  const observation = decode(codec(), "MatchPolicy", '{"kind":"Literal","value":{"text":"a"}}');
  expect(observation.accepted).toBe(false);
});
