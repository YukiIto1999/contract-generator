# CONTRIBUTING

この文書の読み手は、このリポジトリを変更する開発者である。

## 開発環境

devenv が Node、.NET SDK、Rust と clippy、C の toolchain と、Medium の sandbox に使う `bwrap` を管理する。
作業前に、リポジトリの root で `devenv shell` を実行し、`npm ci` で依存を導入する。
direnv を使うなら、初回に `direnv allow` を実行すると、root へ移るだけで同じ環境になる。

生成した C# を build する検証は、TypeModeling と EffectSystem の source を使う。
`npm run prepare:native` は、`devenv.lock` に固定した二つの source を `work/native-dependencies/` へ書き込み可能な写しとして用意し、NuGet の依存を restore して脆弱性を監査する。
写しを build 出力ごと作り直すため、作業木で C# の test を走らせる前に実行する。
受入は、受入専用の clone で入力が前回の走行と変わったときに、この準備を自ら実行する。
監査は外部への接続を要するため、Medium の sandbox の外で実行する。
SDK の報告で全 project の監査が実行されたことを確かめ、監査に通った package の名前・版・SHA-512 と監査時刻を、追跡対象外の `work/native-package-audit.json` に記録する。
`npm run prepare:native` は続けて、`src/targets/rust/dependencies.ts` が生成 crate に完全一致で固定した直接の依存を registry で解決し、その閉包を Cargo の cache へ取得する。
Cargo は yank された版や存在しない版への完全一致の固定を解決しないため、固定した版が yank されると、offline の Rust の受入より前にこの準備が crate の名前を挙げて失敗する。
その固定は利用者の生成した crate も解決できないので、最新のリリースへ移す。
`npm run audit:native` は、写しを作り直さずに監査と Rust の依存の解決だけを実行して記録を更新する。

この準備と監査は入力が変わったときにしか走らないため、固定した版が後から registry で取り下げられても、それだけでは誰も気付かない。
`npm run audit:registry` は、入力の変更と無関係に、利用者が解決する固定の版がまだ registry にあるかを確かめる。
対象は、生成した `Cargo.toml` が完全一致で固定する crate、生成した TypeScript が import し、README が利用者に `package.json` の版で入れさせる npm の package（`src/targets/typescript/runtime-packages.ts`）、`work/native-package-audit.json` に記録した TypeModeling と EffectSystem の NuGet の閉包である。
crates.io の yank、npm の deprecate と unpublish、NuGet の unlist と deprecated、registry に無い版を取り下げとみなし、版と移す先を挙げて失敗する。
registry へ接続できない、または答えを読めない版は、取り下げられていないとはみなさず、未確認として失敗する。
NuGet の閉包は最後の監査の記録から読むため、記録が無ければ未確認になる。
終了 status は、取り下げた版があれば 1、取り下げは無いが未確認の版があれば 75（`EX_TEMPFAIL`）であり、定時の実行は 75 だけを時間を置いてやり直す。
受入はこの照合を含めない。受入は送る commit の内容を判定し、registry の状態はその内容ではなく、照合を受入に入れると接続できない間は送れなくなるためである。
代わりに、開発機の dotfiles の定時の user timer が main checkout でこの照合を毎日実行し、失敗は `dotfiles-doctor` の FAIL として残る。
リリースでは `verify:summary` が受入の前にこの照合を実行する。

## 構成

| path                        | 内容                                                            |
| --------------------------- | --------------------------------------------------------------- |
| `lib/main.tsp`              | 契約の作者が import する profile の宣言                         |
| `src/profile/`              | TypeSpec の意味情報を解釈し、非公開の契約モデルへ正規化する処理 |
| `src/model/`                | 各言語の生成部が共有する非公開の契約モデル                      |
| `src/targets/<言語>/`       | 契約モデルからその言語のコードを生成する処理                    |
| `src/projections/`          | 参照用の JSON Schema、OpenAPI、文書の投影                       |
| `src/publication/`          | 出力ディレクトリの所有の確認と、全体を一度に置き換える公開処理  |
| `src/profile/tests/medium/` | 実 TypeSpec compiler と標準 library を使う profile の検証       |
| `tests/fixtures/`           | 共有の契約と、生成コードを呼び出す言語ごとの driver             |
| `tests/arch/medium/`        | 公開 export と生成器の依存境界の検証                            |
| `tests/integration/medium/` | compiler、filesystem、別 process、localhost を使う検証          |
| `scripts/verification/`     | collection の分類と、size 別 runner の起動・隔離・完了の検査    |
| `nx.json`、`project.json`   | 検証の task graph と、内容 cache の入力の宣言                   |

TypeSpec の decorator を解釈するのは `src/profile/` だけであり、生成部は契約モデルだけを読む。
生成部が意味を保てない宣言は、黙って落とさず、元の宣言位置を持つ診断として返す。

## 検証

検証は、`devenv shell` の中で、リポジトリの root にある package scripts を入口にする。
devenv の外からは、`devenv shell -- npm run verify:push` のように同じ入口を devenv の中で呼ぶ。
検査の定義と実行の正本は、Nx の [`project.json`](./project.json) と [`nx.json`](./nx.json) だけに置く。
package scripts は、[`tiergate.json`](./tiergate.json) の上限で `timeout` に包んだ `nx run` を呼ぶだけの入口であり、検査の定義を持たない。
受入の `verify:push` と `verify:summary` は、同じ形の入口の `verify:push:run` と `verify:summary:run` を、送る候補を取り出した受入専用の clone で呼ぶ。

| 目的             | 入口                                                                             | 確認する保証                                                                                                                                                                                                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 受入             | `npm run verify:push`                                                            | build、型検査、format・lint、lock file の既知の脆弱性の照合、公開 export と生成器の依存境界、Small の test、実 compiler を使う profile・生成・公開・復旧・所有権と fixture 準備の test、宣言した Rust 最小版での生成 Rust の実 compile と実行、生成 TypeScript・C# の実 compile と実行、HTTP・別 process の IPC、実 WebView の受入 |
| 作業中の確認     | `npm run verify`                                                                 | 受入のうち、言語ごとの受入（TypeScript・C#・Rust・WebView）を除いた task                                                                                                                                                                                                                                                           |
| 作業中の確認     | `vp test run`、`node scripts/verification/run-suite.ts <collection> <module>...` | 選んだ module の test                                                                                                                                                                                                                                                                                                              |
| cache の鍵の照合 | `npm test`                                                                       | build と全 collection を size 別 runner で一度ずつ実行する検査であり、内容 cache の結果を使わない                                                                                                                                                                                                                                  |

受入は、`develop` へ統合する内容に対して一度、`npm run verify:push` で行い、この入口の成功が受入を決める。
受入が判定するのは送る候補、つまり HEAD の commit であり、作業木の未 commit の変更は受入に含めない。
`verify:push` と `verify:summary` は、[`devenv.nix`](./devenv.nix) の `verify-candidate` を呼び、HEAD を受入専用の clone（`$DEVENV_STATE/accept/contract-generator`、つまり `.devenv/state/accept/contract-generator/`）へ detach して取り出し、その中の devenv で候補自身の `verify-candidate-run` を走らせる。
受入専用の clone は走行をまたいで使い回し、走行の前に `checkout --force` と `clean -ffdq` で候補の木に合わせ、追跡外で `.gitignore` に除外されない file を消す。
`verify-candidate-run` は、`package-lock.json` が前回の走行と違えば `npm ci` を、`devenv.nix`・`devenv.lock`・native fixture の準備の script・生成 Rust の依存の固定（`src/targets/rust/dependencies.ts`）が違えば `prepare:native` の二つの段（`npm run prepare:csharp` と `npm run prepare:rust`）を実行してから、`verify:push:run` か `verify:summary:run` を実行する。
一つの検査が落ちても残りを走らせ、落ちた検査と、使う成果物が無くて走らせなかった検査を最後にまとめて出す。
準備の一方の段が落ちても、もう一方の段の成果物を使う言語の検査は走らせる。
二つの受入が同じ clone を同時に使わないよう、`verify-candidate` は `$DEVENV_STATE/accept/lock` の錠を取り、受入の process には錠の file descriptor を渡さない。
受入の走行中に作業木を変えても受入に混ざらないため、受入の間も作業木で作業を続けられる。
`verify:push:run` と `verify:summary:run` は、`timeout` に包んだ `nx run` を [`candidate.ts`](./scripts/verification/candidate.ts) の下で起動し、開始と終了で受入専用の clone に未 commit の変更（追跡していない file を含み、`.gitignore` で除外したものは数えない）が無く、HEAD が変わっていないことを確かめ、外れたら受入を不成立にする。
リリースの準備の commit は、`verify:push` の代わりに、[リリース](#リリース)の手順 3 の `npm run verify:summary` で受入を行う。
この入口は `verify-push` と同じ task graph を実行してから tag の要約を作るため、同じ候補に `verify:push` を重ねて実行しない。
受入は、`develop` へ統合する開発者が自分で走らせる。
作業中は変更が触れた性質の検査だけを回し、Git のコミットごとに受入の入口を待たない。
`verify-push` は `verify` の task を同じ task graph に含める。
受入専用の clone は作業木と別の Nx の内容 cache を自身の `.nx/` に持ち、前回までの受入と同じ入力の task の結果を再利用し、作業木の `npm run verify` の結果は使わない。
C#・Rust・WebView の受入は cache せず毎回実行する。
`npm test` は受入ではなく、cache の鍵が入力を漏らしている具体的な疑いがあるときに、cache を使わない結果と照らす入口である。
受入は影響範囲で検査を選んで省かず、毎回すべての検査の結果で判定する。
test の置き場の外にある判定器（task graph と cache の鍵、型検査の設定、字下げと C# の診断の設定、runner・collection の分類・test report の検査・構造検査の script、C# の依存の監査の照合、走行の上限）は、root の [`.gitattributes`](./.gitattributes) に `judge` 属性で宣言する。
同じ変更で変えた判定器は、比較元の版の宣言で `git --attr-source=<比較元> diff --name-status <比較元> -- ':(attr:judge)'` から挙げ、test の置き場の変更と `.gitattributes` の変更と合わせて出所を示す。
build と test と lint の設定を一つに持つ `vite.config.ts` と、入口の script を持つ `package.json` は判定器だけの file ではないため宣言せず、変えたときは差分の該当箇所を判定器の変更として挙げる。

### 選択と失敗

[`scripts/verification/suites.ts`](./scripts/verification/suites.ts) が、`src/`、`tests/`、`scripts/` の全 `.test.ts` を重複のない collection へ分類する。

| collection                              | size   | 入口          | 置き場                                                               |
| --------------------------------------- | ------ | ------------- | -------------------------------------------------------------------- |
| `small`                                 | Small  | `verify`      | `src/` と `scripts/` の対象のコードと同じ場所                        |
| `profile`                               | Medium | `verify`      | `src/profile/tests/medium/`                                          |
| `arch`                                  | Medium | `verify`      | `tests/arch/medium/`                                                 |
| `local`                                 | Medium | `verify`      | `tests/integration/medium/` の emitter・公開・fixture 準備・検証入口 |
| `typescript`、`csharp`、`rust`、`tauri` | Medium | `verify:push` | `tests/integration/medium/` の言語ごとの受入                         |

新しい test が未分類の場合と、必須 collection が空の場合は失敗する。
選択した module の集合と実行結果を照合し、runner が返す native test ID が全て passed でなければ失敗する。
skip、未完了、収集時の失敗、実行件数 0 は合格にしない。
collection は task graph の順に一つずつ実行する。
作業中の確認には、`vp test run` を直接使うか、`node scripts/verification/run-suite.ts <collection> <module>...` で collection の size 別 runner の隔離の中で選んだ module を実行する。
module を選んだ実行は、実行した module の完了と全ての test の passed を検査するが、collection 全体の discovery と test report を要求も出力もしないので、collection の受入の結果にならず、内容 cache にも入らない。

### size 別 runner

Small の collection は `unshare --user --map-current-user --net` の中で実行し、loopback を含む全ての network へ接続できない。
test を実行する Vitest の worker は、読取りを一つも許可しない Node の permission model で動き、filesystem の読み書き、別 process、worker thread、native addon、内部 binding を使えない。
worker の entry は存在しない仮想 path であり、Node が entry に与える読取りの許可もどの file にも届かない。
worker の起動に要る Vitest の module と、選択した test の実行時依存 package は、[`runner-snapshot.ts`](./scripts/verification/runner-snapshot.ts) が実行前に Node の resolver で literal の import・require の閉包を解決して source ごと集め、[`small-pool.ts`](./scripts/verification/small-pool.ts) が標準入力で worker へ渡す。
worker の [`memory-loader.ts`](./scripts/verification/memory-loader.ts) はこの固定した snapshot だけから module を解決して読み込み、snapshot にない module は見つからない module として失敗させ、filesystem へ問い合わせない。
test の module と、その依存の package は Vitest の本体が変換し、IPC で worker へ渡す。
変換後にも残る CommonJS の require は、この事前に集めた package の閉包から読み込み、型だけの import は閉包へ含めない。
CommonJS の snapshot は directive prologue を保ったまま Node の `createRequire` を接続し、ESM から読み込んだ場合も同期 hook を通して依存を解決する。
snapshot file は読み書きできず、Small の test が snapshot を保存しようとすると失敗する。

Medium の collection は `bwrap` の中で実行し、root を読取り専用で bind し、repository、sandbox 専用の `/tmp` と `/dev/shm`、既存の呼び出し元の `TMPDIR`・`TMP`・`TEMP`・XDG の cache・Cargo・NuGet・.NET の cache だけを書込み可能にする。
`run-suite.ts` は許可した非秘密の変数だけを検査へ渡し、devenv が設定した native の library path、compiler・linker の flags と、それらを有効にする Nix の host-target marker をその値のまま渡す。
network と PID の namespace を分けるため、loopback だけに接続でき、外部の network への経路を持たず、sandbox の終了時に中の process は全て終わる。
`bwrap` と `unshare` は追加の capability を要求しない。

`run-suite.ts` は collection を実行する前に、同じ wrapper の中で [`sandbox-probe.ts`](./scripts/verification/sandbox-probe.ts) を実行する。
この probe は、RFC 5737 の `192.0.2.1` への接続が `ENETUNREACH` で拒否されることと、loopback への接続が Medium では成功し Small では拒否されることを観測する。
Small では、同じ引数と loader で起動した worker で、repository・test runner・依存の package の読取り、一時領域への書込み、別 process と worker thread の起動、内部 binding の利用が `ERR_ACCESS_DENIED` になることも観測する。
観測が一つでも合わなければ、その collection を実行せずに失敗する。

`verify:push` は `devenv shell` と必要な依存 cache の準備を前提とし、受入専用の clone の `npm ci` と `npm run prepare:native` は `verify-candidate-run` が実行する。
`npm run prepare:native` は外部へ接続して監査するため、受入専用の clone で準備の入力が変わった最初の受入は外部へ接続できる状態で実行する。
Medium の受入は外部の network へ接続できないため、NuGet・Cargo の依存と WebView の Cargo の依存は事前に取得する。
必要な toolchain、sandbox の道具、source project、GUI 用の native library がない場合は、skip ではなく失敗する。
C# の隔離した restore は監査を繰り返さず、解決した全 package の名前・版・SHA-512 が監査記録と一致することを確かめてから build する。
監査記録がない場合と内容が一致しない場合は失敗する。
この記録は監査時点の脆弱性情報を表し、現在も脆弱性がないことの保証ではないため、公開前にはオンラインで再監査する。
`npm run verify:push` の `test-rust-minimum` は、`rust` collection を `RUST_CONTRACT_EXACT_MINIMUM=1` を付けて実行する。
この変数を受けた collection の fixture helper は、`RUSTC` を尊重した `rustc` と `cargo` が `src/targets/rust/dependencies.ts` の `rustMinimumVersion` と完全に同じ版であることを要求し、合わなければ全ての Rust の test file が読み込みの時点で失敗する。
新しい版、古い版、版を読み取れない出力は失敗とする。
`test-rust-minimum` は `test-rust` と別の target であり、別の test report（`rust-minimum.tests.json`）を持つ。
どちらも cache せず実行するため、新しい compiler や `npm test` で得た結果を `verify:push` の最小版の結果として使わない。
最小版の検証も同じ `rust` collection の test で行い、その版の実際の compiler で生成 crate を build して実行する。
`npm test` の `test-rust` と開発中の fixture helper は、この変数がなければ `rustMinimumVersion` 以上の版を受け入れる。
Rust と WebView の初回の依存取得は受入走行と分け、[fixture の手順](./tests/fixtures/tauri/README.md) に従う。
検証入口は `RUST_CONTRACT_FETCH=0` を設定し、受入の途中で Rust の依存を取得しない。
devenv は `RUST_CONTRACT_TARGET_DIR` を Git の追跡対象外の `work/rust-target/` に設定し、生成 crate の Rust の受入は fixture ごとの target を走行の間で共有する。
走行ごとの一時 target では、毎回すべての依存を compile し直すためである。
受入専用の clone の受入も、clone 自身の `work/rust-target/` ではなく、作業木の `work/rust-target/` を使う。
どちらも追跡している `Cargo.lock` と同じ toolchain から build するため、compile 済みの依存を二つ目の写しを持たずに使い回せ、同時の走行は Cargo の build directory の錠で待つ。

### task graph と内容 cache

task の依存と結果の再利用は、Nx の task graph と内容 cache が担う。
cache は Git の追跡対象外の `.nx/` にあり、`npx nx reset` で捨てても source は失われず、次の走行が必要な task を実行する。
build と各 collection は target であり、`verify` は作業中の確認の target を、`verify-push` は `verify` と lock file の照合と言語ごとの受入の target を、`test-all` は build と全 collection を束ねる target である。
`verify-push` は `test-rust-minimum` を、`test-all` は `test-rust` を使い、両者は別の test report を持つ。

各 target の入力は、`nx.json` の `namedInputs` と `project.json` の `inputs` に宣言する。
入力は import の閉包ではなく、collection ごとに宣言した file の集合、build が出力する `dist/`、runtime の識別、環境変数で構成する。
静的参照だけでは表せない fixture と生成物も入力に宣言し、関係を collection 内で細かく解決できなければ、その collection の全範囲へ広げる。
`src/` と `lib/` の変更は生成器を使う collection の入力であり、fixture と test の変更は、それを使う collection の入力である。
無関係な README の変更は、cache 可能な test の結果を失効させず、format の入力として `check` だけを再実行させる。

C#・Rust の受入は、workspace 外の project 参照、MSBuild の import、Cargo の設定や依存 source を読む。
これらの閉包を検証入口で再実装して cache key を作らず、collection 全体を毎回実行し、build の増分処理は MSBuild と Cargo に委ねる。
npm の依存は `package-lock.json` が識別し、実行する Node は版と実行 file の path を runtime の入力に含める。
Nix が供給する Node の path は build ごとの store path であり、同じ版の別の build も区別する。
`PATH` の値そのものは入力に含めない。
呼び出した端末の `PATH` は toolchain と無関係な項目で変わり、同じ toolchain で得た結果をすべて失効させるためである。
cache する task が `PATH` から起動する他の道具は、解決した実行 file の path を runtime の入力に含める（`local` の `mkfifo`）。
Small と Medium の runner の道具は、`unshare` と `bwrap` の版を入力に含める。
native library の検索 path は、devenv が固定の値に設定する `LD_LIBRARY_PATH` を入力に含める。
必要な tool がなければ task は skip ではなく失敗する。
WebView の受入は、実行時に作る Xvfb・D-Bus と描画経路の状態を入力の同一性で保証できないため、cache せず毎回実行する。
cache の結果は同じ local 実行者の結果の再利用用であり、署名済みの CI attestation や第三者の結果の信頼検証ではない。

build の出力 `dist/` と、各 collection の test report `work/verification/<collection>.tests.json` は target の outputs であり、cache 可能な target の cache hit では復元される。
`local` の入力は build の `dist/` を含み、`local` と `tauri` は build に依存する。
失敗・中断した task は cache に入らない。
再実行では、入力が変わった task と未完了の task だけが実行され、影響のない成功は cache から再利用される。
入口は自動 retry を行わず、原因への修正や環境の回復を確かめてから再開する。

### 時間と資源

一走行の上限は、終わらない走行と資源の占有を止めるためだけに置き、[`tiergate.json`](./tiergate.json) を正本とする。
key は npm の script 名ではなく入口の task の名前であり、`verify` の上限は `verify`、`verify:push`・`verify:summary`・`npm test` の上限は `verify-push` に置く。
上限は Node と Nx の起動・入力の算出・build・検査・資源待ち・結果確定を含む走行全体に適用し、package scripts は同じ `seconds` で `timeout --signal=TERM --kill-after=30s` の下に `nx run` を起動する。
上限に達した走行と caller の取り消しでは、`timeout` が所有する process group へ SIGTERM を送り、30 秒後に SIGKILL へ進め、失敗の終了 status を返す。
Medium の sandbox では、PID namespace の終了が中の全ての process を終わらせる。
停止の猶予は上限の延長や追加の検査時間ではない。
走行の開始後に上限を延ばさず、未実行と中断を成功へ書き換えない。
Nx の出力が、各 task の cache hit と実行と経過時間を残す。
`verify-push` の上限の 3600 秒は、他の build や test と CPU を取り合う走行の実測から決めた。
cache が空の状態の `verify:push` を同じ WSL2 で他の走行なしに 5 回測ると、build から typescript までが 32〜34 秒、csharp が 168〜182 秒、rust が 569〜651 秒、tauri が 105〜118 秒だった。
並んだ走行で load average が 100〜240 のとき、rust は 1163 秒かかり、task を一つずつ実行する走行全体は 1200 秒の上限で 3 回続けて rust か csharp の途中で切れた。
上限は終わらない走行を止めるためのものであり、混み具合で正常な走行を落とさないよう、混んだ走行の見込み（rust に他の task の約 2 倍を足した約 1900 秒）に約 2 倍の余裕を足した値にする。
一つの test と hook の既定の上限も、Vitest の既定の 5 秒ではなくこの上限にする（[`vite.config.ts`](./vite.config.ts)）。
並んだ走行で CPU を取り合うと、正しい test が 5 秒を超えて落ちるためである。
個々の test と headless の WebView の起動に固定の 60 秒の上限を置かないのも同じ理由で、load average が 60〜110 のとき正しい生成の test と WebView の起動が 60 秒を超えて落ちた。
上限と計時の記録は待ち時間を縮めない。
待ちが問題になったら、Nx の出力でどの task に時間が掛かるかを確かめ、同じ内容の重複と固定費を外す。

lint は警告を失敗として扱い、file は 300 行、関数は 50 行、ネストは 4 段を上限とする。
上限は抑止の指示で回避せず、責務ごとに file と関数を分ける。
root の型検査と lint は、WebView の受入を起動する Node 側の `tests/fixtures/tauri/` の module も対象にする。
期待値は契約から定め、生成器の関数や生成物の出力から計算しない。
生成コードへ入力を中継する driver は、生成コードを呼び出すだけにし、生成器と同じ検証を driver の中に実装しない。
利用側の言語で書く契約の test は、契約から定めた期待値を持ち、保証の一つひとつを個別の test として報告する。

### 依存の既知の脆弱性

npm と Cargo の lock file の既知の脆弱性は、OSV と照合する `scan-dependencies` だけで判定する。
`verify:push` は lock file が変わったときにこの照合を実行し、`verify:summary` は変わっていなくても `npm run scan:dependencies` で照合し直す。
依存を変えたときは、書き換わった lock file を同じコミットに含める。
リリースした版に後から見つかった脆弱性は、毎週の workflow（`.github/workflows/osv-scheduled.yml`）が最新のリリースタグを照合して見つけ、修正した版のリリースで直す。
公開リポジトリの定時の workflow は、60 日間リポジトリに活動が無いと GitHub が止める。
止まったかどうかは `gh workflow list --all` で確かめ、`gh workflow enable osv-scheduled.yml` で再開する。

## ブランチ

統合ブランチは `develop`、リリースブランチは `main` である。
変更は `develop` から枝を切り、作業後に `develop` へ戻す。
`main` へは直接コミットしない。

ブランチ名には、コミットの型と同じ prefix を付ける。

| prefix      | 用途                         |
| ----------- | ---------------------------- |
| `feat/`     | 機能追加                     |
| `fix/`      | バグ修正                     |
| `refactor/` | 挙動を変えない構造改善       |
| `docs/`     | ドキュメント                 |
| `test/`     | テスト                       |
| `style/`    | 挙動に影響しない表記の統一   |
| `chore/`    | 雑務・依存更新・リリース準備 |
| `build/`    | ビルドと検証の構成           |
| `ci/`       | CI 設定                      |

## コミット

コミットの件名は `型: 要約` の一行で書き、型はブランチの prefix に揃え、本文は付けない。
要約の書き方は、[README](./README.ja.md#アーキテクチャの標準) が宣言する architecture-standard の `means/git.md` の「コミットの件名には、変更の対象と、そこで成り立つ結果を書く」と `principles/documentation/sentence-endings.md` に従う。
一つのコミットには一つの関心だけを含め、無関係な変更は分ける。
`Co-authored-by` のような自動生成の痕跡は残さない。

## マージ

`develop` へは `--no-ff` でマージし、マージコミットの件名も一行で `chore: <作業名>の枝の統合` と書く。
作業ブランチは、マージした後に削除する。

## 文書

公開する文書は、README（英語）、README.ja（日本語）、CHANGELOG（英語）、CONTRIBUTING、SECURITY、LICENSE、spec.md である。
README は英語版を正本とし、日本語版を同じ変更で正本に合わせる。
生成器が保証する内容を変えるときは、同じ変更で `spec.md` の受入条件を改める。
日本語の文書は、architecture-standard の `principles/documentation/sentence-endings.md` に従い、段落と箇条書きを句点で終わる完結した文で書き、一つの文を一行に置く。
継続する読み手のための文書は `docs/` に置いて Git で追跡し、計画、調査、実験、下書きは Git の追跡対象から除外した `work/` に置く。
設計判断の理由は、`work/` だけに残さず、コード、テスト、コミット、実装コメントから辿れるようにする。

## リリース

1. `develop` から切った `chore/vX.Y.Z` の枝で、`CHANGELOG.md` の Unreleased の内容を、セマンティックバージョニングに従う該当バージョンの節へ移し、空の Unreleased の節を残す。
   同じ枝で `npm version X.Y.Z --no-git-tag-version` を実行し、`package.json` と `package-lock.json` の `version` を同じ版にする。
2. `chore: X.Y.Z のリリース準備` でコミットし、`develop` へマージする。
3. マージしたコミットで、外部へ接続できる状態で `devenv shell -- npm run verify:summary` を実行し、受入専用の clone での package の再監査、固定した版の取り下げの照合、lock file の照合、受入、要約の作成が通ることを確かめる。
4. `main` をそのコミットへ fast-forward で進め、`git tag -a vX.Y.Z -F .devenv/state/accept/contract-generator/work/verification/release-summary.txt` で要約を本文にした注釈タグを付け、`main`、`develop`、タグをプッシュする。

要約は、`verify:push` の全 task の成功と、その test report `work/verification/*.tests.json` から作り、cache の結果を新たに作らない。
`npm run verify:summary` は、Nx の `verify-summary` target を実行する。
依存先の `verify-push` と要約の作成を、同じ期限の内側で完了させる。
要約だけを受入専用の clone の `work/verification/release-summary.txt` に出力する。
command が失敗した場合、以前の file を今回の要約として使わない。
内容は、tag が指す commit、toolchain（Node、.NET SDK、rustc、cargo、GTK・WebKitGTK・libsoup の版）、build・型検査・check の成功と、collection ごとの passed の test の件数と module の数である。
入力を閉じた task だけが内容 cache を使い、C#・Rust・WebView の受入は毎回実行する。
task が失敗している場合と、checkout に未 commit の変更がある場合は、新しい要約を作らずに失敗する。
要約も同じ local 実行者の記録であり、署名済みの attestation や第三者の検証ではない。

パッケージレジストリへは配布せず、利用側はチェックアウトしたリポジトリのリリースタグを参照する。
利用側は `git tag -n99 vX.Y.Z` でその版の要約を読み、取り込んだ commit が tag の指す commit と一致することを確かめる。

### 公開した版

公開したタグは消さず、別のコミットへ付け直さない。
利用側はタグの名前で中身を固定しているので、直すときは新しい版を新しいタグで出す。

公開した版の取り下げは、タグをプッシュする所有者（YukiIto1999）が判断する。
所有者でない者が中身を作った版は、修正版を待たずに直ちに取り下げる。
重大な欠陥か脆弱性のある版は、修正版が出るまで使わせ続ける害のほうが大きいときに取り下げる。
それ以外の欠陥は取り下げず、次の版で直して CHANGELOG に書く。

取り下げるときは、タグを残したまま、README（英日）の導入の節に、取り下げた版、理由、代わりの版を書いて `main` へ出す。
脆弱性と侵害は、GitHub のセキュリティアドバイザリでも知らせる。
