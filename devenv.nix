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
    # 呼び手の値の指す先はこの shell の compiler より新しい glibc で build した library
    # GNU ld が link する共有 library の依存をそこから探すことによる WebKitGTK を link するだけの program の GLIBC_2.43 の symbol での失敗
    # npm の配布済み binary が要る libstdc++ と zlib の渡し元は compiler と同じ nixpkgs
    LD_LIBRARY_PATH = lib.makeLibraryPath [ pkgs.stdenv.cc.cc.lib pkgs.zlib ];
    GIO_EXTRA_MODULES = "${pkgs.glib-networking}/lib/gio/modules";
    XDG_DATA_DIRS = "${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}";
    CONTRACT_GENERATOR_TYPEMODELING_SOURCE = "${inputs.typemodeling-dotnet}";
    CONTRACT_GENERATOR_EFFECTSYSTEM_SOURCE = "${inputs.effectsystem-dotnet}";
    TypeModelingProjectPath = "${config.devenv.root}/work/native-dependencies/typemodeling-dotnet/src/TypeModeling/TypeModeling.csproj";
    EffectSystemProjectPath = "${config.devenv.root}/work/native-dependencies/effectsystem-dotnet/src/EffectSystem/EffectSystem.csproj";
    # 走行をまたいで共有する Rust の target
    # 走行ごとの一時の target を使わない理由は Rust の受入のたびの生成 crate の依存すべての compile のやり直し
    # verify-candidate が受入の clone にも渡す target は clone 自身の target でなくこの作業木の target
    # どちらも追跡する Cargo.lock と同じ toolchain からの build のため二つ目の写しを持たずに使い回せる compile 済みの依存
    # 同時の走行は Cargo の build directory の錠での待ち
    RUST_CONTRACT_TARGET_DIR = "${config.devenv.root}/work/rust-target";
  };

  # 検証の入口は package.json の script
  # 検査の定義の置き場が Nx の project.json だけのためここに置く script は受入が候補を取り出すものだけ

  # 送る commit(HEAD)の受入
  # 呼び手は走らせる package script を $1 に渡す `npm run verify:push` と `npm run verify:summary`
  # 受入専用の clone($DEVENV_STATE/accept/contract-generator)への HEAD の取り出しとその中の候補の devenv での候補自身の verify-candidate-run の走行
  # 作業木の未 commit の変更は受入の対象の外で走行の間も続けられる作業木での作業
  # clone が走行をまたいで使い回すものは node_modules と準備した native の source と Nx の cache
  # 追跡外で無視されない file は走行の前に消去
  # 強制終了された走行が clone に残した git の錠も次の checkout を落とすので走行の前に消去
  # 二つの受入が同じ clone を同時に使わないための錠
  # 錠の descriptor を渡さない理由は受入が残しうる Nx の daemon が錠を持ち続けるため
  scripts.verify-candidate.exec = ''
    set -euo pipefail
    run=$1
    candidate=$(git rev-parse --verify 'HEAD^{commit}')
    accept="$DEVENV_STATE/accept"
    tree="$accept/contract-generator"
    # Medium の sandbox による共有の Rust の target の書き込み可能な bind は target が在るときだけなので新しい作業木では先に作成
    mkdir -p "$accept" "$RUST_CONTRACT_TARGET_DIR"
    exec 9>"$accept/lock"
    ${pkgs.util-linux}/bin/flock 9
    [ -d "$tree/.git" ] || git clone --quiet --no-checkout . "$tree"
    find "$tree/.git" -name '*.lock' -type f -delete
    git -C "$tree" fetch --quiet --force origin "$candidate" '+refs/tags/*:refs/tags/*'
    git -C "$tree" checkout --quiet --detach --force "$candidate"
    git -C "$tree" clean -ffdq
    echo "$run: 送る候補 $candidate を $tree で受け入れる" >&2
    cd "$tree"
    devenv shell -- verify-candidate-run "$run" "$RUST_CONTRACT_TARGET_DIR" 9>&-
  '';

  # 受入専用の clone の中の受入
  # npm の依存の導入と native の source の準備と package の監査は入力が前回の走行と違うときだけ
  # 続く走行は Rust の target の $2 での package script の $1
  # リリースの要約だけの照合: package の監査のオンラインでのやり直し
  # リリースの要約だけの照合: 固定した版が registry で取り下げられていないこと
  # リリースの要約だけの照合: cache した照合の後に公開された脆弱性と lock file
  # 一つが落ちても残りを走らせて最後に出力するものは落ちた検査と走らせなかった検査
  # 要約の作成は全ての照合が通ったときだけ
  # C# の準備と Rust の取得は別の段
  # 段が落ちたときに外す検査はその成果物を使うものだけ(残りの言語は実行)
  scripts.verify-candidate-run.exec = ''
    set -euo pipefail
    unmet=()
    lock_digest=$(sha256sum package-lock.json)
    if [ "$(cat node_modules/.accept-package-lock 2>/dev/null)" != "$lock_digest" ]; then
      npm ci || {
        echo "$1: 不合格 npm ci" >&2
        echo "$1: 未実行 すべての検査（原因 npm ci）" >&2
        exit 1
      }
      echo "$lock_digest" >node_modules/.accept-package-lock
    fi
    native=$(git rev-parse HEAD:devenv.nix HEAD:devenv.lock HEAD:scripts/prepare-native-fixtures.ts HEAD:scripts/fetch-rust-crates.ts HEAD:scripts/native-fixtures HEAD:src/targets/rust/dependencies.ts)
    csharp=
    rust=
    if [ "$(cat work/.accept-native 2>/dev/null)" != "$native" ]; then
      csharp=prepare:csharp
      rust=prepare:rust
    elif [ "$1" = verify:summary:run ]; then
      csharp=audit:csharp
      rust=prepare:rust
    fi
    ready=verify-without-native
    if [ -z "$csharp" ] || npm run "$csharp"; then
      ready+=,test-csharp
    else
      unmet+=("不合格 $csharp" "未実行 test-csharp（原因 $csharp）")
      # 残る監査の記録は前の候補のもの
      rm -f work/native-package-audit.json
    fi
    if [ -z "$rust" ] || npm run "$rust"; then
      ready+=,test-rust-minimum,test-tauri
    else
      unmet+=("不合格 $rust" "未実行 test-rust-minimum と test-tauri（原因 $rust）")
    fi
    if [ "''${#unmet[@]}" -eq 0 ]; then echo "$native" >work/.accept-native; else rm -f work/.accept-native; fi
    if [ "$1" = verify:summary:run ]; then
      npm run audit:registry || unmet+=("不合格 audit:registry")
      npm run scan:dependencies || unmet+=("不合格 scan:dependencies")
    fi
    run=("$1")
    [ "''${#unmet[@]}" -eq 0 ] || run=(verify:push:part -- "$ready")
    export RUST_CONTRACT_TARGET_DIR="$2"
    status=1
    npm run "''${run[@]}" || { status=$?; unmet+=("不合格 ''${run[0]}（落ちた検査は上の Nx の一覧）"); }
    [ "''${#unmet[@]}" -gt 0 ] || exit 0
    printf "$1: %s\n" "''${unmet[@]}" >&2
    exit "$status"
  '';
}
