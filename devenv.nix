{ pkgs, inputs, config, lib, ... }:

{
  packages = [
    pkgs.git
    pkgs.nodejs_24
    pkgs.dotnet-sdk_10
    pkgs.rustc
    pkgs.cargo
    pkgs.clippy
    pkgs.gcc
    pkgs.gnumake
    pkgs.pkg-config
    pkgs.openssl
    pkgs.openssl.dev
    pkgs.cacert
    pkgs.gtk3
    pkgs.gtk3.dev
    pkgs.webkitgtk_4_1
    pkgs.webkitgtk_4_1.dev
    pkgs.glib-networking
    pkgs.gsettings-desktop-schemas
    pkgs.dbus
    pkgs.xvfb-run
    # The Medium runner isolates each collection with bwrap; the shell supplies it instead of the host system.
    pkgs.bubblewrap
    # scan-dependencies checks the lock files against the OSV database.
    pkgs.osv-scanner
  ];

  env = {
    DOTNET_CLI_TELEMETRY_OPTOUT = "1";
    DOTNET_NOLOGO = "1";
    # The caller's LD_LIBRARY_PATH names libraries built against a newer glibc than this shell's compiler. GNU ld searches it for the
    # dependencies of every shared library it links, so a trivial program linked against WebKitGTK failed on GLIBC_2.43 symbols.
    # Prebuilt npm binaries still need a libstdc++ and zlib, which this shell takes from the same pinned nixpkgs as its compiler.
    LD_LIBRARY_PATH = lib.makeLibraryPath [ pkgs.stdenv.cc.cc.lib pkgs.zlib ];
    GIO_EXTRA_MODULES = "${pkgs.glib-networking}/lib/gio/modules";
    XDG_DATA_DIRS = "${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}";
    CONTRACT_GENERATOR_TYPEMODELING_SOURCE = "${inputs.typemodeling-dotnet}";
    CONTRACT_GENERATOR_EFFECTSYSTEM_SOURCE = "${inputs.effectsystem-dotnet}";
    TypeModelingProjectPath = "${config.devenv.root}/work/native-dependencies/typemodeling-dotnet/src/TypeModeling/TypeModeling.csproj";
    EffectSystemProjectPath = "${config.devenv.root}/work/native-dependencies/effectsystem-dotnet/src/EffectSystem/EffectSystem.csproj";
    # A temporary target per run is not used: it recompiles every dependency of the generated crates on each Rust acceptance.
    # verify-candidate passes this target of the working tree to the acceptance clone instead of the clone's own: both build from the
    # same tracked Cargo.lock files with this toolchain, so the acceptance reuses the compiled dependencies rather than keeping a second
    # copy of them, and Cargo's lock on each build directory makes a concurrent run wait instead of writing the same files.
    RUST_CONTRACT_TARGET_DIR = "${config.devenv.root}/work/rust-target";
  };

  # Acceptance of the commit to send: `npm run verify:push` and `npm run verify:summary` call this script with the package script to run.
  # It checks HEAD out into the acceptance clone $DEVENV_STATE/accept/contract-generator and runs the candidate's own
  # verify-candidate-run there, in the candidate's devenv shell, so uncommitted changes of the working tree never enter the acceptance and
  # editing may continue while it runs. The clone persists between runs to reuse its node_modules, prepared native sources and Nx
  # cache; untracked files that are not ignored are removed before each run. The lock keeps two acceptances off the same clone, and
  # the acceptance, which may leave an Nx daemon behind, does not inherit its descriptor.
  scripts.verify-candidate.exec = ''
    set -euo pipefail
    run=$1
    candidate=$(git rev-parse --verify 'HEAD^{commit}')
    accept="$DEVENV_STATE/accept"
    tree="$accept/contract-generator"
    # The Medium sandbox binds the shared Rust target writable only when it exists, so a fresh working tree creates it first.
    mkdir -p "$accept" "$RUST_CONTRACT_TARGET_DIR"
    exec 9>"$accept/lock"
    ${pkgs.util-linux}/bin/flock 9
    [ -d "$tree/.git" ] || git clone --quiet --no-checkout . "$tree"
    git -C "$tree" fetch --quiet --force origin "$candidate" '+refs/tags/*:refs/tags/*'
    git -C "$tree" checkout --quiet --detach --force "$candidate"
    git -C "$tree" clean -ffdq
    echo "$run: 送る候補 $candidate を $tree で受け入れる" >&2
    cd "$tree"
    devenv shell -- verify-candidate-run "$run" "$RUST_CONTRACT_TARGET_DIR" 9>&-
  '';

  # The acceptance inside the acceptance clone: installs the npm dependencies and prepares the native sources with their package audit
  # when their inputs differ from the previous run there, then runs the package script $1 with the Rust target $2.
  # The release summary audits the packages online again, checks that no pinned version was withdrawn from its registry, and scans the lock
  # files for vulnerabilities published since the cached scan, as a release requires.
  scripts.verify-candidate-run.exec = ''
    set -euo pipefail
    lock_digest=$(sha256sum package-lock.json)
    if [ "$(cat node_modules/.accept-package-lock 2>/dev/null)" != "$lock_digest" ]; then
      npm ci
      echo "$lock_digest" >node_modules/.accept-package-lock
    fi
    native=$(git rev-parse HEAD:devenv.nix HEAD:devenv.lock HEAD:scripts/prepare-native-fixtures.ts HEAD:scripts/native-fixtures HEAD:src/targets/rust/dependencies.ts)
    if [ "$(cat work/.accept-native 2>/dev/null)" != "$native" ]; then
      npm run prepare:native
      echo "$native" >work/.accept-native
    elif [ "$1" = verify:summary:run ]; then
      npm run audit:native
    fi
    if [ "$1" = verify:summary:run ]; then
      npm run audit:registry
      npm run scan:dependencies
    fi
    export RUST_CONTRACT_TARGET_DIR="$2"
    exec npm run "$1"
  '';

}
