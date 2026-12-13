import { expect, test } from "vite-plus/test";
import type { Pin } from "./pins.ts";
import { crateIndexPath, report, standingOf, standings, type Fetch } from "./withdrawals.ts";

/** Registry answer of a fake registry: a JSON body, a status without body, or a failed connection */
type Answer = object | string | number | Error;

/** Fake registry that answers fixed documents and records the headers it was sent
 * @param documents - Answer by URL; an unknown URL answers 404
 * @returns HTTP client and the headers of every request by URL
 */
function registry(documents: Readonly<Record<string, Answer>>): {
  fetch: Fetch;
  headers: Map<string, Readonly<Record<string, string>>>;
} {
  const headers = new Map<string, Readonly<Record<string, string>>>();
  const fetch: Fetch = (url, init) => {
    headers.set(url, init.headers);
    const answer = documents[url] ?? 404;
    if (answer instanceof Error) return Promise.reject(answer);
    if (typeof answer === "number") return Promise.resolve(new Response(null, { status: answer }));
    const body = typeof answer === "string" ? answer : JSON.stringify(answer);
    return Promise.resolve(new Response(body, { status: 200 }));
  };
  return { fetch, headers };
}

const crate = (version: string): Pin => ({ registry: "crates.io", name: "serde", version });
const npm = (version: string): Pin => ({ registry: "npm", name: "@scure/base", version });
const nuget = (version: string): Pin => ({ registry: "NuGet", name: "System.Memory", version });

/** Sparse index of serde in which 1.0.229 is yanked, as crates.io records it */
const serdeIndex = [
  { name: "serde", vers: "1.0.228", yanked: false },
  { name: "serde", vers: "1.0.229", yanked: true },
  { name: "serde", vers: "1.0.230", yanked: false },
]
  .map((release) => JSON.stringify(release))
  .join("\n");
const serdeUrl = "https://index.crates.io/se/rd/serde";
const scureUrl = "https://registry.npmjs.org/@scure%2fbase";
const scureDocument = {
  versions: {
    "2.3.0": { deprecated: "use 2.4.0" },
    "2.4.0": {},
    "2.4.1": { deprecated: "" },
  },
};
const memoryLeaf = (version: string) =>
  `https://api.nuget.org/v3/registration5-gz-semver2/system.memory/${version}.json`;
const memoryCatalog = (version: string) =>
  `https://api.nuget.org/v3/catalog0/system.memory.${version}.json`;

const fake = registry({
  [serdeUrl]: `${serdeIndex}\n`,
  [scureUrl]: scureDocument,
  [memoryLeaf("4.5.5")]: { listed: true, catalogEntry: memoryCatalog("4.5.5") },
  [memoryCatalog("4.5.5")]: { id: "System.Memory", version: "4.5.5" },
  [memoryLeaf("4.5.4")]: { listed: false, catalogEntry: memoryCatalog("4.5.4") },
  [memoryLeaf("4.5.3")]: { catalogEntry: memoryCatalog("4.5.3") },
  [memoryCatalog("4.5.3")]: {
    deprecation: { reasons: ["Legacy"], message: "Use the platform's System.Memory" },
  },
  [memoryLeaf("4.5.2")]: { listed: true, catalogEntry: memoryCatalog("4.5.2") },
  [memoryCatalog("4.5.2")]: { deprecation: null },
});

test.each([
  ["a crate version that crates.io lists", crate("1.0.230")],
  ["a crate version next to a yanked one", crate("1.0.228")],
  ["an npm version without deprecation", npm("2.4.0")],
  ["an npm version whose deprecation was withdrawn", npm("2.4.1")],
  ["a listed NuGet version without deprecation", nuget("4.5.5")],
  ["a NuGet version with an explicit null deprecation", nuget("4.5.2")],
])("%s is available", async (_name, pin) => {
  expect(await standingOf(pin, fake.fetch)).toEqual({ kind: "available" });
});

test.each([
  ["a yanked crate version", crate("1.0.229"), "yanked"],
  ["a crate version absent from the index", crate("1.0.231"), "absent from the index"],
  [
    "a crate absent from the index",
    { registry: "crates.io", name: "serde_yaml_ng", version: "0.1.0" } as const,
    "the crate is absent from the index",
  ],
  ["a deprecated npm version", npm("2.3.0"), "deprecated: use 2.4.0"],
  ["an unpublished npm version", npm("2.2.0"), "unpublished"],
  [
    "an unpublished npm package",
    { registry: "npm", name: "lossless-json", version: "4.3.3" } as const,
    "the package is unpublished",
  ],
  ["an unlisted NuGet version", nuget("4.5.4"), "unlisted"],
  [
    "a deprecated NuGet version",
    nuget("4.5.3"),
    "deprecated (Legacy): Use the platform's System.Memory",
  ],
  ["a NuGet version absent from the registration", nuget("4.5.1"), "absent from the registration"],
])("%s is withdrawn", async (_name, pin, reason) => {
  expect(await standingOf(pin, fake.fetch)).toEqual({ kind: "withdrawn", reason });
});

test.each([
  ["a registry that answers with a server error", { [serdeUrl]: 503 }, crate("1.0.230")],
  ["an unreachable registry", { [serdeUrl]: new Error("getaddrinfo ENOTFOUND") }, crate("1.0.230")],
  ["an index entry that is not JSON", { [serdeUrl]: "<html>" }, crate("1.0.230")],
  ["an index entry without a yanked flag", { [serdeUrl]: { vers: "1.0.230" } }, crate("1.0.230")],
  ["an npm document without versions", { [scureUrl]: {} }, npm("2.4.0")],
  [
    "a NuGet registration whose catalog entry is missing",
    { [memoryLeaf("4.5.5")]: { listed: true, catalogEntry: memoryCatalog("4.5.5") } },
    nuget("4.5.5"),
  ],
])("%s leaves the pin unverified, never available", async (_name, documents, pin) => {
  const standing = await standingOf(pin, registry(documents).fetch);
  expect(standing.kind).toBe("unverified");
});

test("npm is asked for the abbreviated document, which carries the deprecation of every version", async () => {
  await standingOf(npm("2.4.0"), fake.fetch);
  expect(fake.headers.get(scureUrl)).toEqual({ accept: "application/vnd.npm.install-v1+json" });
});

test.each([
  ["a", "1/a"],
  ["ab", "2/ab"],
  ["url", "3/u/url"],
  ["Serde", "se/rd/serde"],
  ["json-event-parser", "js/on/json-event-parser"],
])("the sparse index path of %s is %s", (name, path) => {
  expect(crateIndexPath(name)).toBe(path);
});

test("a report fails on a withdrawn pin and names where it moves", async () => {
  const outcome = report(await standings([crate("1.0.229"), crate("1.0.230")], fake.fetch), []);
  expect(outcome).toEqual({
    lines: [
      "withdrawn: crates.io serde 1.0.229: yanked; move the pin in src/targets/rust/dependencies.ts to a released version",
      "Checked 2 pins: 1 withdrawn, 0 unverified",
    ],
    outcome: "withdrawn",
  });
});

test("a withdrawn pin decides the outcome even when another pin is unverified", async () => {
  const outcome = report(await standings([crate("1.0.229")], fake.fetch), ["NuGet: no receipt"]);
  expect(outcome.outcome).toBe("withdrawn");
});

test("a report fails when a registry or a pin source could not be read", async () => {
  const unreachable = registry({ [serdeUrl]: 503 });
  const outcome = report(await standings([crate("1.0.230")], unreachable.fetch), [
    "NuGet: no receipt",
  ]);
  expect(outcome.outcome).toBe("unverified");
  expect(outcome.lines.at(-1)).toBe("Checked 1 pins: 0 withdrawn, 2 unverified");
});

test("a report of available pins passes", async () => {
  const outcome = report(await standings([crate("1.0.230"), npm("2.4.0")], fake.fetch), []);
  expect(outcome).toEqual({
    lines: ["Checked 2 pins: 0 withdrawn, 0 unverified"],
    outcome: "available",
  });
});
