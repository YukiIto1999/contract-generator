import type { Suite } from "./suites.ts";

/** Passed native test identities and completed modules that the acceptance reporter wrote for a collection */
export interface TestReport {
  /** Checkout-relative test modules that completed */
  readonly modules: readonly string[];
  /** Passed native test identities */
  readonly ids: readonly string[];
}

/** Tool identities of the environment that ran the acceptance */
export interface Toolchain {
  /** Node release such as `v24.21.0` */
  readonly node: string;
  /** Output of `dotnet --info` */
  readonly dotnet: string;
  /** Output of `rustc -vV` */
  readonly rustc: string;
  /** Output of `cargo -vV` */
  readonly cargo: string;
  /** Output of `pkg-config --modversion gtk+-3.0 webkit2gtk-4.1 libsoup-3.0` */
  readonly webkit: string;
}

/** Static tasks whose success `verify:push` implies */
const staticTasks = ["build", "typecheck", "check"] as const;

/** Collections of `verify:push` with the report that proves each, which for rust is the exact-minimum run */
export const summarizedCollections: readonly (readonly [collection: Suite, report: string])[] = [
  ["small", "small"],
  ["profile", "profile"],
  ["arch", "arch"],
  ["local", "local"],
  ["typescript", "typescript"],
  ["csharp", "csharp"],
  ["rust", "rust-minimum"],
  ["tauri", "tauri"],
];

/** Release number of a Rust tool from its `-vV` identity
 * @param tool - Tool name printed first
 * @param identity - Output of `<tool> -vV`
 * @returns Release such as `1.94.0`
 * @throws {@link Error} An identity of another shape
 */
function rustRelease(tool: string, identity: string): string {
  const release = new RegExp(`^${tool} (\\d+\\.\\d+\\.\\d+)(?: |$)`, "m").exec(identity)?.[1];
  if (release === undefined) throw new Error(`The ${tool} identity has no release`);
  return release;
}

/** .NET SDK release of a `dotnet --info` output
 * @param info - Output of `dotnet --info`
 * @returns SDK version such as `10.0.201`
 * @throws {@link Error} An output without an SDK version
 */
function dotnetSdk(info: string): string {
  const version = /\.NET SDK:\s+Version:\s+(\S+)/.exec(info)?.[1];
  if (version === undefined) throw new Error("The dotnet identity has no SDK version");
  return version;
}

/** Whether a stored value is the report of a collection that passed at least one test
 * @param report - Report name
 * @param value - Stored JSON
 * @returns The report, narrowed to what the summary reads
 * @throws {@link Error} A missing report and a report that records no passed test
 */
function passedReport(report: string, value: unknown): TestReport {
  const tests = value as Partial<TestReport> | undefined;
  if (tests?.modules === undefined || tests.ids === undefined)
    throw new Error(`No ${report} test report; run npm run verify:push on a clean checkout first`);
  if (tests.ids.length === 0 || tests.modules.length === 0)
    throw new Error(`The ${report} test report records no passed test`);
  return { modules: tests.modules, ids: tests.ids };
}

/** One count of the form `3 tests in 1 module`
 * @param tests - Passed identities and completed modules of a collection
 * @returns Count line body
 */
function count(tests: TestReport): string {
  const modules = tests.modules.length;
  return `${tests.ids.length} tests in ${modules} ${modules === 1 ? "module" : "modules"}`;
}

/**
 * Text of an annotated release tag from the reports that `npm run verify:push` leaves
 * @param commit - Commit whose inputs `verify:push` has just passed
 * @param toolchain - Tool identities of the environment that ran it
 * @param reports - Stored report JSON by report name
 * @returns The commit, the toolchain and the number of passed tests per collection
 * @throws {@link Error} A collection without a passing report, or an identity that has no release
 */
export function releaseSummary(
  commit: string,
  toolchain: Toolchain,
  reports: Readonly<Record<string, unknown>>,
): string {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Not a full commit id: ${commit}`);
  const counts = summarizedCollections.map(
    ([collection, report]) => `${collection}: ${count(passedReport(report, reports[report]))}`,
  );
  const [gtk, webkit, soup] = toolchain.webkit.trim().split("\n");
  return (
    [
      "verify:push summary",
      `commit: ${commit}`,
      `node: ${toolchain.node}`,
      `dotnet SDK: ${dotnetSdk(toolchain.dotnet)}`,
      `rustc: ${rustRelease("rustc", toolchain.rustc)}`,
      `cargo: ${rustRelease("cargo", toolchain.cargo)}`,
      `gtk+-3.0: ${gtk}`,
      `webkit2gtk-4.1: ${webkit}`,
      `libsoup-3.0: ${soup}`,
      ...staticTasks.map((task) => `${task}: passed`),
      ...counts,
    ].join("\n") + "\n"
  );
}
