import { Err, Ok, type Result } from "ts-results-es";
import type { GeneratedFile } from "../../src/model/contract-model.ts";
import { parseReceipt } from "../native-fixtures/package-audit.ts";

/** Registry that serves a pinned package */
export type Registry = "crates.io" | "npm" | "NuGet";

/** One exact version that consumers of the generated code resolve from a registry */
export interface Pin {
  /** Registry that serves the package */
  readonly registry: Registry;
  /** Package name as the registry spells it */
  readonly name: string;
  /** Exact version */
  readonly version: string;
}

/** Exact Cargo dependency declaration, plain or as a table, with its package name and version */
const exactCrate = /^([A-Za-z0-9_-]+) = (?:\{ version = )?"=([^"]+)"/;

/** Pins without repeats
 * @param pins - Pins in discovery order
 * @returns The first occurrence of every registry, name and version
 */
function unique(pins: readonly Pin[]): Pin[] {
  const seen = new Map<string, Pin>();
  for (const pin of pins) seen.set(`${pin.registry} ${pin.name} ${pin.version}`, pin);
  return [...seen.values()];
}

/** Exact crate pins of generated Cargo manifests
 * @param manifests - Generated `Cargo.toml` files
 * @returns Every registry dependency pinned with `=`; path dependencies between generated crates are not registry pins
 */
export function cratePins(manifests: readonly GeneratedFile[]): Pin[] {
  return unique(
    manifests.flatMap((file) =>
      file.content.split("\n").flatMap((line): Pin[] => {
        const match = exactCrate.exec(line);
        return match === null
          ? []
          : [{ registry: "crates.io", name: match[1] ?? "", version: match[2] ?? "" }];
      }),
    ),
  );
}

/** npm manifest fields that declare versions */
interface NpmManifest {
  /** Runtime dependencies by name */
  readonly dependencies?: Readonly<Record<string, string>>;
  /** Development dependencies by name */
  readonly devDependencies?: Readonly<Record<string, string>>;
}

/** Versions of generated TypeScript's runtime packages that consumers install
 * @param manifestText - The generator's `package.json`, whose exact versions the README tells consumers to install
 * @param names - Runtime packages that generated TypeScript imports
 * @returns One pin per package, or the packages that the manifest does not declare
 */
export function npmPins(manifestText: string, names: readonly string[]): Result<Pin[], string> {
  const manifest = JSON.parse(manifestText) as NpmManifest;
  const pins: Pin[] = [];
  const undeclared: string[] = [];
  for (const name of names) {
    const version = manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];
    if (version === undefined) undeclared.push(name);
    else pins.push({ registry: "npm", name, version });
  }
  return undeclared.length === 0
    ? Ok(pins)
    : Err(`package.json declares no version of ${undeclared.join(", ")}`);
}

/** NuGet packages that the restore of the generated C# projects' source dependencies resolved
 * @param receiptText - Receipt of the last native package audit
 * @returns One pin per audited package, or the reason that the receipt names none
 */
export function nugetPins(receiptText: string): Result<Pin[], string> {
  const receipt = parseReceipt(receiptText);
  if (receipt === undefined) return Err("the native package audit receipt is not one it wrote");
  return Ok(
    [...receipt.packages.keys()].map((identity) => {
      const separator = identity.lastIndexOf("/");
      return {
        registry: "NuGet",
        name: identity.slice(0, separator),
        version: identity.slice(separator + 1),
      };
    }),
  );
}
