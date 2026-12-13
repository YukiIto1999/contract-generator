import type { Pin } from "./pins.ts";

/** HTTP client with the shape of the global `fetch`; tests replace it with a fake registry */
export type Fetch = (
  url: string,
  init: { readonly headers: Readonly<Record<string, string>> },
) => Promise<Response>;

/** Registry state of one pinned version */
export type Standing =
  | { readonly kind: "available" }
  | { readonly kind: "withdrawn"; readonly reason: string }
  | { readonly kind: "unverified"; readonly reason: string };

/** Pin with its registry state */
export interface PinStanding {
  /** Checked pin */
  readonly pin: Pin;
  /** State that the registry reported */
  readonly standing: Standing;
}

/** Outcome of one registry request */
type Fetched =
  | { readonly kind: "body"; readonly text: string }
  | { readonly kind: "absent"; readonly url: string }
  | { readonly kind: "failed"; readonly reason: string };

const available: Standing = { kind: "available" };
const withdrawn = (reason: string): Standing => ({ kind: "withdrawn", reason });
const unverified = (reason: string): Standing => ({ kind: "unverified", reason });

/** crates.io sparse index root */
const crateIndex = "https://index.crates.io";
/** npm registry root */
const npmRegistry = "https://registry.npmjs.org";
/** NuGet registration root with SemVer 2.0.0 packages */
const nugetRegistration = "https://api.nuget.org/v3/registration5-gz-semver2";

/** Body of one registry document
 * @param fetch - HTTP client
 * @param url - Document address
 * @param headers - Request headers
 * @returns The body, a document that the registry does not have, or a failure that proves nothing about the pin
 */
async function fetchDocument(
  fetch: Fetch,
  url: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Fetched> {
  try {
    const response = await fetch(url, { headers });
    if (response.status === 404 || response.status === 410) return { kind: "absent", url };
    if (!response.ok) return { kind: "failed", reason: `${url} answered ${response.status}` };
    return { kind: "body", text: await response.text() };
  } catch (error) {
    return { kind: "failed", reason: `${url} is unreachable: ${describe(error)}` };
  }
}

/** Message of a failure with the causes that Fetch wraps
 * @param error - Thrown value
 * @returns Messages of the error and its causes, outermost first
 */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause === undefined ? error.message : `${error.message}: ${describe(error.cause)}`;
}

/** Sparse index path of a crate
 * @param name - Crate name
 * @returns Path below the index root, as Cargo's sparse protocol derives it from the lowercase name
 */
export function crateIndexPath(name: string): string {
  const lower = name.toLowerCase();
  if (lower.length <= 2) return `${lower.length}/${lower}`;
  if (lower.length === 3) return `3/${lower.slice(0, 1)}/${lower}`;
  return `${lower.slice(0, 2)}/${lower.slice(2, 4)}/${lower}`;
}

/** State of a crate version in its sparse index file
 * @param text - Index file, one JSON release per line
 * @param version - Pinned version
 * @returns Yanked or absent versions are withdrawn
 */
function crateStanding(text: string, version: string): Standing {
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const release = JSON.parse(line) as { readonly vers?: unknown; readonly yanked?: unknown };
    if (release.vers !== version) continue;
    if (release.yanked === true) return withdrawn("yanked");
    return release.yanked === false ? available : unverified("the index entry has no yanked flag");
  }
  return withdrawn("absent from the index");
}

/** State of an npm version in the abbreviated package document
 * @param text - Abbreviated package document
 * @param version - Pinned version
 * @returns Unpublished or deprecated versions are withdrawn
 */
function npmStanding(text: string, version: string): Standing {
  const document = JSON.parse(text) as {
    readonly versions?: Readonly<Record<string, { readonly deprecated?: unknown }>> | null;
  };
  const versions = document.versions;
  if (typeof versions !== "object" || versions === null)
    return unverified("the package document lists no versions");
  const release = Object.hasOwn(versions, version) ? versions[version] : undefined;
  if (release === undefined) return withdrawn("unpublished");
  const deprecated = release.deprecated;
  return typeof deprecated === "string" && deprecated !== ""
    ? withdrawn(`deprecated: ${deprecated}`)
    : available;
}

/** Deprecation text of a NuGet catalog entry
 * @param text - Catalog entry of one package version
 * @returns Reasons and message of the deprecation, or none for a package version that is not deprecated
 */
function nugetDeprecation(text: string): string | undefined {
  const entry = JSON.parse(text) as {
    readonly deprecation?: {
      readonly reasons?: readonly string[];
      readonly message?: string;
    } | null;
  };
  const deprecation = entry.deprecation;
  if (deprecation === undefined || deprecation === null) return undefined;
  const message = deprecation.message === undefined ? "" : `: ${deprecation.message}`;
  return `deprecated (${(deprecation.reasons ?? []).join(", ")})${message}`;
}

/** State of a crate pin
 * @param pin - crates.io pin
 * @param fetch - HTTP client
 * @returns Registry state
 */
async function crateStandingOf(pin: Pin, fetch: Fetch): Promise<Standing> {
  const fetched = await fetchDocument(fetch, `${crateIndex}/${crateIndexPath(pin.name)}`);
  if (fetched.kind === "absent") return withdrawn("the crate is absent from the index");
  return fetched.kind === "failed"
    ? unverified(fetched.reason)
    : crateStanding(fetched.text, pin.version);
}

/** State of an npm pin
 * @param pin - npm pin
 * @param fetch - HTTP client
 * @returns Registry state
 */
async function npmStandingOf(pin: Pin, fetch: Fetch): Promise<Standing> {
  const fetched = await fetchDocument(fetch, `${npmRegistry}/${pin.name.replace("/", "%2f")}`, {
    accept: "application/vnd.npm.install-v1+json",
  });
  if (fetched.kind === "absent") return withdrawn("the package is unpublished");
  return fetched.kind === "failed"
    ? unverified(fetched.reason)
    : npmStanding(fetched.text, pin.version);
}

/** State of a NuGet pin from its registration leaf and catalog entry
 * @param pin - NuGet pin
 * @param fetch - HTTP client
 * @returns Registry state
 */
async function nugetStandingOf(pin: Pin, fetch: Fetch): Promise<Standing> {
  const leafUrl = `${nugetRegistration}/${pin.name.toLowerCase()}/${pin.version.toLowerCase()}.json`;
  const leaf = await fetchDocument(fetch, leafUrl);
  if (leaf.kind === "absent") return withdrawn("absent from the registration");
  if (leaf.kind === "failed") return unverified(leaf.reason);
  const registration = JSON.parse(leaf.text) as {
    readonly listed?: unknown;
    readonly catalogEntry?: unknown;
  };
  if (registration.listed === false) return withdrawn("unlisted");
  if (typeof registration.catalogEntry !== "string")
    return unverified(`${leafUrl} names no catalog entry`);
  const entry = await fetchDocument(fetch, registration.catalogEntry);
  if (entry.kind === "absent") return unverified(`${entry.url} is absent`);
  if (entry.kind === "failed") return unverified(entry.reason);
  const deprecation = nugetDeprecation(entry.text);
  return deprecation === undefined ? available : withdrawn(deprecation);
}

/** Registry state of one pin
 * @param pin - Pin to check
 * @param fetch - HTTP client
 * @returns Withdrawn for a yanked, unpublished, unlisted, deprecated or absent version; unverified when the registry gave no usable answer
 */
export async function standingOf(pin: Pin, fetch: Fetch): Promise<Standing> {
  try {
    switch (pin.registry) {
      case "crates.io":
        return await crateStandingOf(pin, fetch);
      case "npm":
        return await npmStandingOf(pin, fetch);
      case "NuGet":
        return await nugetStandingOf(pin, fetch);
    }
  } catch (error) {
    return unverified(`unreadable registry answer: ${describe(error)}`);
  }
}

/** Registry state of every pin
 * @param pins - Pins to check
 * @param fetch - HTTP client
 * @returns Pins with their states in input order
 */
export async function standings(pins: readonly Pin[], fetch: Fetch): Promise<PinStanding[]> {
  return Promise.all(pins.map(async (pin) => ({ pin, standing: await standingOf(pin, fetch) })));
}

/** Where a withdrawn pin of each registry moves to a released version */
const owners: Readonly<Record<Pin["registry"], string>> = {
  "crates.io": "move the pin in src/targets/rust/dependencies.ts to a released version",
  npm: "move the version in package.json and in the README install commands to a released version",
  NuGet: "move the pin in the TypeModeling or EffectSystem source that restores it",
};

/** Report of a registry check
 * @param results - Pins with their states
 * @param problems - Pins that could not be collected, which count as unverified
 * @returns One line per withdrawn or unverified pin and a closing count, with the worst state: withdrawn over unverified over available
 */
export function report(
  results: readonly PinStanding[],
  problems: readonly string[],
): { readonly lines: string[]; readonly outcome: Standing["kind"] } {
  const lines: string[] = [];
  let withdrawnCount = 0;
  let unverifiedCount = problems.length;
  for (const { pin, standing } of results) {
    const subject = `${pin.registry} ${pin.name} ${pin.version}`;
    if (standing.kind === "withdrawn") {
      withdrawnCount += 1;
      lines.push(`withdrawn: ${subject}: ${standing.reason}; ${owners[pin.registry]}`);
    } else if (standing.kind === "unverified") {
      unverifiedCount += 1;
      lines.push(`unverified: ${subject}: ${standing.reason}`);
    }
  }
  lines.push(...problems.map((problem) => `unverified: ${problem}`));
  lines.push(
    `Checked ${results.length} pins: ${withdrawnCount} withdrawn, ${unverifiedCount} unverified`,
  );
  const outcome =
    withdrawnCount > 0 ? "withdrawn" : unverifiedCount > 0 ? "unverified" : "available";
  return { lines, outcome };
}
