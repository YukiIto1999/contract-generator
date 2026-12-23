import { spawnSync } from "node:child_process";

/** Non-secret environment passed to verification subprocesses */
const environmentNames = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LC_ALL",
  "TZ",
  "DOTNET_ROOT",
  "DOTNET_ROOT_X64",
  "DOTNET_CLI_HOME",
  "DOTNET_MULTILEVEL_LOOKUP",
  "DOTNET_ROLL_FORWARD",
  "NUGET_PACKAGES",
  "TypeModelingProjectPath",
  "EffectSystemProjectPath",
  "CARGO_HOME",
  "RUSTUP_HOME",
  "RUSTUP_TOOLCHAIN",
  "RUST_CONTRACT_TARGET_DIR",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "LD_LIBRARY_PATH",
  "LIBRARY_PATH",
  "PKG_CONFIG_PATH",
  "PKG_CONFIG_LIBDIR",
  "C_INCLUDE_PATH",
  "CPLUS_INCLUDE_PATH",
  "CPATH",
  "NIX_CFLAGS_COMPILE",
  "NIX_LDFLAGS",
  "NIX_CC",
  "NIX_BINTOOLS",
  "NIX_STORE",
  "NIX_BUILD_CORES",
  "NIX_SSL_CERT_FILE",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "FONTCONFIG_FILE",
  "FONTCONFIG_PATH",
  "XDG_DATA_DIRS",
  "GIO_EXTRA_MODULES",
  "GSETTINGS_SCHEMA_DIR",
  "GTK_PATH",
  "WEBKIT_DISABLE_DMABUF_RENDERER",
  "WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS",
  "LIBGL_ALWAYS_SOFTWARE",
  "CC",
  "CXX",
  "AR",
  "RUSTC",
  "CARGO_BUILD_JOBS",
  "XDG_CACHE_HOME",
] as const;

/** Nix wrapper markers that enable the shell's host compiler and linker flags; the wrapper they belong to is identified by `NIX_CC` and `NIX_BINTOOLS` */
const nativeWrapperTargetName = /^NIX_(?:CC|BINTOOLS)_WRAPPER_TARGET_HOST_[a-z0-9_]+$/;

/** The size runner's acceptance selection, read only here among the package's modules */
export interface AcceptanceSelection {
  /** Collection named by `CONTRACT_TEST_SUITE`, or undefined for every collection */
  readonly suite: string | undefined;
  /** Evidence destination named by `CONTRACT_TEST_REPORT` */
  readonly report: string | undefined;
  /** `CONTRACT_TEST_FOCUSED=1`: a focused local run that does not require every suite */
  readonly focused: boolean;
}

/** Acceptance selection from the process environment
 * @returns Suite, report destination, and focus of this run
 */
export function acceptanceSelection(): AcceptanceSelection {
  return {
    suite: process.env.CONTRACT_TEST_SUITE,
    report: process.env.CONTRACT_TEST_REPORT,
    focused: process.env.CONTRACT_TEST_FOCUSED === "1",
  };
}

/** Whole host environment for the native fixture tools, which resolve their own pinned tool locations from it
 * @returns The process environment
 */
export function hostEnvironment(): NodeJS.ProcessEnv {
  return process.env;
}

/** Deterministic public-tool environment without credential forwarding
 * @returns Environment shared by sandbox probes and check execution
 */
export function verificationEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of environmentNames)
    if (process.env[name] !== undefined) env[name] = process.env[name];
  for (const name in process.env)
    if (nativeWrapperTargetName.test(name) && process.env[name] !== undefined)
      env[name] = process.env[name];
  return {
    ...env,
    CI: "1",
    NO_COLOR: "1",
    DOTNET_NOLOGO: "1",
    DOTNET_CLI_UI_LANGUAGE: "en",
    DOTNET_CLI_TELEMETRY_OPTOUT: "1",
    VSLANG: "1033",
    RUST_CONTRACT_FETCH: "0",
  };
}

/** Required executable identity without build or installation
 * @param command - Executable and version arguments
 * @param env - Actual check environment
 * @returns Observed successful tool output
 * @throws {@link Error} Missing executable or nonzero identity probe
 */
export function probe(command: readonly string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync(command[0]!, command.slice(1), {
    env,
    encoding: "utf8",
    timeout: 10_000,
  });
  if (result.error !== undefined || result.status !== 0)
    throw new Error(
      `Required environment unavailable: ${command.join(" ")}: ${result.error?.message ?? result.stderr}`,
    );
  return result.stdout.trim();
}
