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
    # Medium の runner が collection ごとの隔離に使う bwrap
    pkgs.bubblewrap
    pkgs.osv-scanner
  ];

  env = {
    DOTNET_CLI_TELEMETRY_OPTOUT = "1";
    DOTNET_NOLOGO = "1";
    # 呼び手の LD_LIBRARY_PATH の置き換え
    # 呼び手の値は、この shell の compiler より新しい glibc で build した library を指す。GNU ld は link する共有 library の依存をそこから探し、
    # WebKitGTK を link するだけの program が GLIBC_2.43 の symbol で失敗した
    # npm の配布済み binary が要る libstdc++ と zlib は、compiler と同じ nixpkgs から渡す
    LD_LIBRARY_PATH = lib.makeLibraryPath [ pkgs.stdenv.cc.cc.lib pkgs.zlib ];
    GIO_EXTRA_MODULES = "${pkgs.glib-networking}/lib/gio/modules";
    XDG_DATA_DIRS = "${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}";
    CONTRACT_GENERATOR_TYPEMODELING_SOURCE = "${inputs.typemodeling-dotnet}";
    CONTRACT_GENERATOR_EFFECTSYSTEM_SOURCE = "${inputs.effectsystem-dotnet}";
    TypeModelingProjectPath = "${config.devenv.root}/work/native-dependencies/typemodeling-dotnet/src/TypeModeling/TypeModeling.csproj";
    EffectSystemProjectPath = "${config.devenv.root}/work/native-dependencies/effectsystem-dotnet/src/EffectSystem/EffectSystem.csproj";
    # 走行をまたいで共有する Rust の target
    # 走行ごとの一時の target は、Rust の受入のたびに生成 crate の依存をすべて compile し直すので使わない
    # verify-candidate は受入の clone にも、clone 自身の target でなくこの作業木の target を渡す。どちらも追跡する Cargo.lock と同じ toolchain から
    # build するので、compile 済みの依存を二つ目の写しを持たずに使い回せ、同時の走行は Cargo の build directory の錠で待つ
    RUST_CONTRACT_TARGET_DIR = "${config.devenv.root}/work/rust-target";
  };

  # 検証の入口は package.json の script。検査の定義を Nx の project.json だけに置くので、ここには受入が候補を取り出す script だけを置く

  # 送る commit(HEAD)の受入
  # `npm run verify:push` と `npm run verify:summary` が、走らせる package script を $1 に渡して呼ぶ
  # HEAD を受入専用の clone($DEVENV_STATE/accept/contract-generator)へ取り出し、その中の候補の devenv で候補自身の verify-candidate-run を走らせる
  # 作業木の未 commit の変更は受入に入らず、走行の間も作業木で作業を続けられる
  # clone は走行をまたいで node_modules と準備した native の source と Nx の cache を使い回し、追跡外で無視されない file は走行の前に消す
  # 二つの受入が同じ clone を同時に使わないよう錠を取る。受入が残しうる Nx の daemon が錠を持ち続けないよう、錠の descriptor は渡さない
  scripts.verify-candidate.exec = ''
    set -euo pipefail
    run=$1
    candidate=$(git rev-parse --verify 'HEAD^{commit}')
    accept="$DEVENV_STATE/accept"
    tree="$accept/contract-generator"
    # Medium の sandbox が共有の Rust の target を書き込み可能に bind するのは、それが在るときだけ。新しい作業木では先に作る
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

  # 受入専用の clone の中の受入
  # npm の依存の導入と、native の source の準備と package の監査は、入力が前回の走行と違うときだけ行う
  # 続けて package script の $1 を、Rust の target の $2 で走らせる
  # リリースの要約では、package の監査をオンラインでやり直し、固定した版が registry で取り下げられていないことを確かめ、
  # cache した照合の後に公開された脆弱性を lock file と照合する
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
