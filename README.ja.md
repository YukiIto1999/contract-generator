[English](README.md) | [日本語](README.ja.md)

# Contract Generator

Contract Generator は、一つの公開契約から、契約の意味を保つ C#・Rust・TypeScript のコードを生成する TypeSpec の emitter である。
言語ごとに、公開型、検証付きの構築、codec、提供側の受理と dispatch、利用側の通信処理を生成し、通信は HTTP と、host が供給する IPC の transport に対応する。
この README の読み手は、契約を記述し、生成されたコードを自分のプロジェクトで使う開発者である。

## 保証する内容

| 領域       | 保証                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| 役割       | `@distinct` を付けた scalar は互いに代入できない型になり、alias は同じ型のままである                          |
| 値         | 長さは Unicode の code point で数え、±(2^53−1) を越える整数と長い十進数は値を保ち、日時は精度と offset を保つ |
| 有無       | 項目の欠落、明示的な `null`、TypeScript の `undefined` を、三つの別の入力として扱う                           |
| 構築       | local な構築と wire からの decode は一つの完成処理を共有し、受理した値か、位置と規則を持つ違反を返す          |
| 未知の入力 | 未知の object 項目は受容して位置と名前を報告し、値は捨て、未知の variant は拒否する                           |
| 既定値     | 既定値は提供側だけが、省略された項目に、HTTP・IPC・直接呼出しのいずれでも同じ規則で適用する                   |
| 結果       | 応答は、body を decode する前に、status、media type、宣言した header で選ぶ                                   |
| 失敗       | 宣言した拒否、契約の不一致、通信の失敗、取り消しを混ぜない                                                    |
| 出力       | 選んだ言語をすべて生成するか、直前の出力に手を付けないかのどちらかであり、同じ入力からは同じ bytes を生成する |

これらは [spec.md](./spec.md) に受入条件として定めてある。

## 導入

リポジトリを同じ workspace に checkout し、依存を導入して build する。
package は registry へ配布しない。

```sh
npm ci
npm run build
```

Node は 24.11 以降の 24 系か 26 以降を使い、`@typespec/compiler` は 1.19.0 を使う。

## 契約の記述

profile を import し、契約を一つの namespace に宣言する。

```typespec
import "../contract-generator/lib/main.tsp";
using ContractGenerator;

namespace Sample;

@distinct
@format("uuid")
scalar RequestId extends string;

@minLength(1)
@maxLength(3)
scalar ShortLabel extends string;

model Receipt {
  value: string;
}

@error
model Rejected {
  code: "invalid";
  message: string;
}

@outcomes
union SubmitOutcome {
  created: Receipt,
  completed: void,
  rejected: Rejected,
}

op submit(id: RequestId, label: ShortLabel, @providerDefault(3) limit?: int32): SubmitOutcome;

@@publish(submit, #["http", "ipc"]);
@@httpBinding(submit, "POST", "/submit");
@@httpResult(submit, "created", 201, "application/json");
@@httpResult(submit, "completed", 204);
@@httpResult(submit, "rejected", 400, "application/json");
@@ipcBinding(submit, "submit");
@@ipcResult(submit, "created", "created");
@@ipcResult(submit, "completed", "completed");
@@ipcResult(submit, "rejected", "rejected");
```

操作は `@outcomes` を付けた名前付きの union を返し、payload の model に `@error` を付けると、その結果は宣言した拒否になる。
成功の結果は 2xx の status に、宣言した拒否は 4xx か 5xx の status に対応付ける。

| decorator                                                 | 意味                                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `@distinct`                                               | その scalar を独立した役割にする                                                                        |
| `@generic`                                                | その model template を、構造的な generics を持つ言語では一つの generic な型としても公開する             |
| `@constant`                                               | その model を型ではなく、継承元の model の名前付きの値として公開する                                    |
| `@friendlyName(name, ...)`                                | TypeSpec の decorator で、template の実体や union の variant の case に、wire の tag と別の名前を付ける |
| `@preserveLexical`                                        | その scalar は値に加えて元の綴りを保つ                                                                  |
| `@outcomes`                                               | その union は操作の結果の一覧である                                                                     |
| `@providerDefault(value)`                                 | 任意の項目が省略されたとき、提供側がその値を使う                                                        |
| `@@publish(op, #["http", "ipc"])`                         | 列挙した binding のすべてで、その操作を生成する                                                         |
| `@@httpBinding(op, method, path, body?)`                  | 経路を定め、`body` には引数名、残りの引数を表す `"*"`、body なしを表す `"-"` のいずれかを書く           |
| `@@httpMultipart(op)`                                     | `"*"` の body を、残りの引数ごとに一つの part を持つ multipart/form-data にする                         |
| `@@httpBodyLimit(target, maxBytes)`                       | 操作の要求 body の最大の大きさを定める。namespace に付けると、より近い宣言のない配下の操作すべてに効く  |
| `@@jsonDepthLimit(namespace, maxDepth)`                   | 契約が decode するすべての JSON 文書で、配列と object の入れ子の最大の深さを定める                      |
| `@filePart`                                               | その model をファイルの part にする。`contentType`、任意の `filename`、base64 の `contents` を持つ      |
| `@@httpParameter(op, parameter, location, wireName)`      | scalar の引数を `path`・`query`・`header` のいずれかに置く                                              |
| `@@httpResult(op, outcome, status, mediaType?, headers?)` | 一つの結果を識別する status、media type、header の厳密な値を定める                                      |
| `@httpApiKeyAuth(location, name)`                         | 空の model を、`header`・`query`・`cookie` のいずれかで key を示す認証の方式にする                      |
| `@httpBearerAuth`                                         | 空の model を、bearer token で示す認証の方式にする                                                      |
| `@@httpSecurity(op, ...schemes)`                          | 経路を満たす資格情報の組を一つ定める。付けるたびに選択肢が増え、方式のない組は認証なしを表す            |
| `@@ipcBinding(op, command)`                               | host の transport へ渡す command 名を定める                                                             |
| `@@ipcResult(op, outcome, tag)`                           | 一つの結果を識別する応答の tag を定める                                                                 |
| `@@writeBack(op, ...sources)`                             | 入力を名指した操作の結果から組み立て直すので、そのどれかが未知の項目を運んだ後は送らない                |
| `@@bindingEncoding(target, binding, encoding)`            | 一つの binding に限って wire の encoding を定める                                                       |

`Page<Item>` のような model template の実体は、それぞれ独立した名前付きの宣言と codec として生成される。
`@friendlyName` がなければ、名前は `PageItem` のように template と引数の名前をつないだものになる。
template に `@generic` を付けると、TypeScript は template を `Page<T>` のような読み取り専用の generic な型としても export し、どの実体もこの型に代入できるので、`Page<T>` に対して一度書いた関数がどの実体も読める。
この generic な型は codec を持たないので、decode は実体の codec で行う。
C# と Rust の型は nominal なので、実体だけを生成する。
`@generic` の field は template parameter、名前付きの宣言、それらの配列、それらの一つと `null` の union のいずれかでなければならず、それ以外の field は emitter が宣言の位置で報告する。

discriminated union の variant の case は tag から名付けられる。
たとえば `MatchPolicy` の `value` variant は、case `Value`、Rust の `MatchPolicyCase::Value`、TypeScript の型 `MatchPolicyValueVariant` になる。
variant に `@friendlyName("Literal")` を付けると、wire の tag は `value` のまま、どの言語でも case の名前が `Literal` になる。
case の名前が生成した member とぶつかると emitter が variant の位置で報告するので、そのときに使う。

`Violation`、`Accepted`、`Result`、`State`、`Handler` のように生成した支援コードが使う名前でも、契約の宣言は契約の名前のまま公開される。
そのとき支援コードがどこへ移るかと、予約として残る少数の名前は、後の言語ごとの節に書く。

`@distinct` を付けた scalar は、TypeScript では brand 付きの型、C# では独自の struct、Rust では newtype の struct になるので、同じ表現を持つ二つの識別子を取り違えられない。
その値は scalar の `create` か `decode` でしか作れず、どちらも宣言した制約を検証する。

`@constant` を付けた model は継承元の model を継ぎ、各 property を literal、enum の member、それらの tuple のいずれかに固定する。
独自の型は生成せず、TypeScript は `const GenerateContentEngineFamily: EngineFamilyDeclaration` を、C# は static class `ContractConstants` の static readonly な field を、Rust は関連関数 `EngineFamilyDeclaration::generate_content_engine_family()` を出す。
値は継承元の model の reader で完成させるので継承元の制約を満たし、literal、enum の member、それらの tuple 以外の property は profile が拒否する。
どの enum も宣言順の member の一覧を持ち、TypeScript は `ProfileKind.members`、C# は `ProfileKind.Members`(`ImmutableArray`)、Rust は `ProfileKind::MEMBERS` で読める。

組み込みの制約、`@doc`、`@encode`、model の `@discriminator`、union の `@discriminated` は、TypeSpec の意味のまま使える。
既定値は `@providerDefault` で書き、組み込みの `= value` による既定値は拒否される。
単純な識別子でない header の key は、``#{`x-kind`: "a"}`` のように backtick で囲む。

経路は、空でなく、`.` でも `..` でもない segment からなる絶対 path にする。
`.` と `..` は、百分率符号化した綴りも拒否する。
空の segment は、末尾の slash に限って許し、placeholder は segment の全体を占める。
同じ method で同じ path に当たりうる二つの経路は、`ambiguous-http-route` として拒否する。
一方が literal で他方が placeholder になる最初の segment で、placeholder の scalar が百分率復号した literal を受け付けないと証明できるときは、別の経路として扱う。
証明に使うのは、string なら UUID の `@format`、`@pattern`、長さの制約で、整数の型なら literal が ASCII の数字を含まないことである。
したがって、`id` が UUID の `GET /runs/{id}` と `GET /runs/summary` は共存でき、制約の無い `string` の placeholder はどの literal とも衝突する。
生成した provider は、二つの経路が最初に異なる segment で literal を placeholder より先に試すので、literal の経路が自分の path を受け持つ。
生成した client は、設定した origin の外へ要求を送らない。
同じ origin へのものも含め、redirect は追わない。
3xx は未宣言の応答として契約の defect にする。
同梱の transport がこの方針を守り、独自の transport にも同じ契約を求める。
path に置く値が空、`.`、`..` のいずれかであるとき、または header に置く値が水平 tab 以外の制御文字を含むとき、その値には wire の形がないので、送信する前に通信の失敗を返す。
header は、platform が空白を取り除く前の元の文字列を検査する。

## 生成

emitter は checkout した path で指定し、option は package 名を key にして書く。

```yaml
emit:
  - "../contract-generator"
options:
  "@yukiito1999/contract-generator":
    emitter-output-dir: "{project-root}/generated"
    namespace: Sample
    targets: [typescript, csharp, rust]
    typescript-effect-module: "./effect.js"
```

```sh
tsp compile main.tsp
```

| option                     | 必須                            | 意味                                                   |
| -------------------------- | ------------------------------- | ------------------------------------------------------ |
| `namespace`                | 必須                            | 生成する公開 namespace                                 |
| `targets`                  | 必須                            | すべて成功させる言語                                   |
| `typescript-effect-module` | TypeScript で操作を生成するとき | `Effect` と `deferEffect` を export する module        |
| `csharp-namespace`         | 任意                            | C# の namespace で、省略時は契約の namespace           |
| `rust-crate-prefix`        | 任意                            | Rust の crate 名の prefix                              |
| `check`                    | 任意                            | 公開済みの出力と比較し、差があれば書き込まずに失敗する |

出力先のディレクトリは emitter が所有する。
自分が生成していないディレクトリと、手で編集された生成ファイルは、上書きせずに拒否する。
公開処理は、隣接する `.<output>.contract-generator.lock` で、同じ規約を使う生成器の所有を排他的にする。
競合する生成や drift 検査は `output-conflict` で失敗し、待機も所有の奪取もしない。
置き換えでは旧い出力を退避してから新しい出力を配置するため、この規約に参加しない reader からは、その間だけ出力がないように見えることがある。
原子的な swap や、電源断に対する永続性の保証ではない。
通常の終了では所有を解放するが、process を強制終了すると所有の印と旧い出力が残ることがある。
emitter は印を削除せず競合を報告し、復旧には所有者が残っていないことの確認と、報告された退避先の保全を済ませてから残存した印を取り除く必要がある。
排他的な所有を得た通常の生成は、出力がなく、検証済みで未編集の旧い出力が一つだけ残っている場合に、それを復元してから処理を続ける。
利用側のリポジトリの検証入口で `check: true` を付けて実行すると、所有の取得や中断からの復旧を行わずに drift を検出できる。

## 出力

| path                                                               | 内容                                                                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `typescript/contract.ts`                                           | 型、構築、codec。`ts-results-es`、`lossless-json`、`@streamparser/json` 0.0.26、`@scure/base` と、pattern がある場合だけ `re2js` に依存する |
| `typescript/provider.ts`、`typescript/client.ts`                   | handler の Interface と dispatch、HTTP と IPC の client                                                                                     |
| `csharp/types/`、`csharp/provider/`、`csharp/client/`              | 三つの project で、types の project は TypeModeling だけを参照する                                                                          |
| `rust/types/`、`rust/transport/`、`rust/provider/`、`rust/client/` | 四つの crate で、types の crate は HTTP にも非同期 runtime にも依存しない                                                                   |
| `schemas/`、`http/openapi.json`、`docs/reference.md`               | 参照用の投影で、完全な検証 schema でも生成の入力でもない                                                                                    |

参照用の投影は、生成物と同じ解釈済みの契約から出力するので、profile が宣言する HTTP の binding と束縛ごとの表現を持つ。
標準の `@typespec/openapi3` と `@typespec/json-schema` はそれらの宣言を読まない。
同じ契約に対してこの emitter と並べて実行できるが、出力は別の HTTP の面を表し、束縛ごとの表現を持たない。
契約駆動の test と交換には `http/openapi.json` を使い、標準の emitter の出力で代えない。
`@@httpSecurity` はそこにだけ、操作の `security` と、方式の model の名前を持つ `components.securitySchemes` として現れる。生成した client と提供側は資格情報を送らず検証もせず、それは host の transport と認証が持つ。
投影で表せない意味は、JSON の投影では `x-contract-limitations` に、`docs/reference.md` では Limitations の節に並べる。汎用の schema 検証が強制しない契約の JSON の深さの上限もここに含む。

生成する handler の Interface は、接続のうち契約側の口である。
手書きの adapter がそれを実装して application を呼ぶので、application は生成コードに依存しない。
生成した提供側は、不正な入力と未知の操作を型付きの結果として host へ返し、応答は host が決める。
取り消しは、どの言語でも固有の終了であり、宣言した拒否、不正な入力の結果、通信の失敗のいずれにも混ぜない。
Rust は `ProviderFailure::Cancelled` と `OperationFailure::Cancelled` を返し、C# は `EffectRuntime` が所有する cancellation token から effect を `EffectExit.Canceled` で終え、TypeScript は待っている結果を `AbortSignal` の reason のまま reject して、呼び出し側の Effect runtime が終了の種類を所有する。
未知の項目の診断は、その項目を含む object を `path` の JSON pointer で、項目の名前を `key` で示す。

TypeScript の `create`、`decode`、`fromWire`、提供側の入力受理は、失敗時に `BoundaryRejection` を返す。
既知の項目の違反は `error.violations`、未知の項目の診断は `error.diagnostics` から読む。
既知の項目が不正な場合も診断は残すが、未知の値はいずれの配列にも含めない。
`encode` と `toWire` の失敗型は、引き続き違反の配列である。

生成した client は、受理した結果（成功と宣言した拒否のどちらも）が持つ未知の項目を無視し、その位置と名前を、値は渡さずに host が与える記録先へ渡す。
TypeScript の記録先は、`HttpClientOptions` と `IpcClientOptions` の任意の `onUnknownMembers` であり、payload が未知の項目を一つ以上運んだときだけ `(operation, diagnostics)` で呼ぶ。
C# の記録先は、`IClientRequirements.UnknownMembers` が返す `UnknownMembers` である。
`new UnknownMembers()` は host へ何も渡さず、`new UnknownMembers(recorder)` は `recorder(operation, members)` を `ImmutableArray<UnknownProperty>` で呼ぶ。
C# の client は、transport が返った後、応答を decode する前に取り消しを確かめるので、それまでに取り消された呼び出しは何も記録せずに `EffectExit.Canceled` で終わる。
記録先が投げた例外は、通信の失敗ではなく呼び出しの欠陥であり、C# は effect を `EffectExit.Defected` で終え、TypeScript は待っている結果をその例外で reject する。
Rust の client は記録先を持たない。

既存の C# の host は次のように移行する。
`IClientRequirements` の実装には `public UnknownMembers UnknownMembers { get; } = new();` を足し、項目を記録するなら `= new(recorder);` とする。
`<Operation>OutcomeCodecs.DecodeIpcEnvelope(json)` を直接呼んでいた箇所は、`DecodeIpcEnvelope(json, _ => { })` として、これまでどおり未知の項目を無視する。

結果から要求を組み立て直す client が、知らない項目を落として送り返すと、送り手の新しい項目を消してしまう。
`@@writeBack(op, ...sources)` は、`op` の入力を名指した読み出しの操作の結果から組み立て直すことを宣言し、client はどれかの source の結果が未知の項目を運んだ後、`op` を送らない。
client はこの記録を、個々の結果ではなく操作の名前で、その client が使われる間ずっと保つ。
その範囲は、TypeScript では `createHttpClient` か `createIpcClient` が返した client の object、C# では requirements が公開する `UnknownMembers` の instance であり、それを使って実行する全ての操作が共有する。
後の結果が未知の項目を持たなくても、拒否は解けない。
client は記録先を呼ぶ前に source を記録するので、記録先が例外を投げても拒否は解けない。
TypeScript は、何も送らずに、未知の項目を受け取った source の名前を持つ `WriteBackRefusal` の `{ kind: "writeBackRefused", sources }` を method の失敗として返す。
C# は、何も送らずに、`CommunicationFailure.Reason` が `"write-back-refused"` の `<Operation>Failure.Communication` を返す。
呼び出しの開始前に取り消された呼び出しは、拒否ではなく取り消しとして終わる。
Rust は呼び出しをまたぐ記録を持たないので、Rust の生成は `@@writeBack` を付けた操作を `rust-unsupported` として報告する。
一つの操作に付ける `@@writeBack` は一つまでで、source を一つ以上、重複させず、自身を含めずに名指す。
各 source は、同じ client が観測できるよう、`op` の全ての binding で公開した公開の操作とする。
emitter はそれ以外の宣言を `invalid-write-back` として報告する。
OpenAPI の投影は書き戻しの source を操作の `x-contract-write-back-sources` に並べ、参照文書は操作の節でそれらを名指す。
拒否を強制するのは生成した client だけであり、汎用の OpenAPI や JSON Schema の利用者は強制しない。

TypeScript の codec は、呼出し stack に依存しない同期処理を行い、深さは契約の JSON の深さの上限だけが縛る。
構築済みの不変な子は再利用し、宣言した項目をたどって祖先へ戻る循環は拒否するが、同じ子の共有は拒否しない。
未知のローカル項目の値は読み取らない。
`encode` は JSON を直接書き出し、`toWire` は独立して所有できる binding の値を作る。
送信前の出力制限は host が担う。要求 body の大きさは、`@@httpBodyLimit` を宣言した操作ではその上限が、それ以外では host が縛る。

JSON の wire profile は、値が等しい場合、escape を解くと名前が等しくなる場合、未知の部分にある場合も含め、object の項目名の重複を拒否する。
文字列と UTF-8 byte 列の入口はいずれも、先頭の BOM と不正な Unicode を置換せずに拒否する。
文字列や項目名の中の U+FEFF、ほかの正しい Unicode、数値の厳密な綴りは、正規化や binary64 の範囲制限を加えずに保つ。
これらの規則で曖昧になる入力は、修復も正規化もせずに拒否する。

## 言語ごとの接続

### TypeScript

生成コードは `ts-results-es` の `Result` と `AsyncResult` を返し、effect の型を自分では定義しない。
`typescript-effect-module` で指定した module は、`(env, signal, deadlineAt) => AsyncResult<A, E>` として呼べる `Effect<Env, E, A>` と、その形の関数を受け取る `deferEffect` を export する。
`createFetchTransport` は signal を引き渡し、redirect を手動処理に固定し、timer を足さない。
browser の `opaqueredirect` 応答も、成功や通信失敗ではなく契約の defect にする。
`createFetchTransport` は、error の種類や名前だけから取り消しを推測しない。
abort 済みの signal のもとで、その reason と同じ値で reject された場合と、platform が別の `AbortError` の `DOMException` で reject した場合に限り、signal の reason を取り消しとしてそのまま返す。
WebKitGTK は、本文の読み取り中の abort で reason を捨てて別の `AbortError` で reject するためである。
signal が abort されていないときの `AbortError` は欠陥とする。
それ以外の非同期の `TypeError` は signal の状態によらず通信失敗とする。
ただし、読み取り開始前から消費済みまたは lock 済みの本文の拒否は欠陥として返す。
同期的な throw と、それ以外の欠陥は変えずに再送出する。
注入する fetcher は native Fetch と同じ失敗契約に従う。
独自 fetcher の実装ミスによる非同期の `TypeError` と通信失敗は識別できない。
host が供給する `RequestBodyReader` も、提供側の要求に対して同じ規則に従う。

生成した module の実行時依存は、利用する application に直接 install する。

```sh
npm install --save-exact ts-results-es@7.1.0 lossless-json@4.3.3 @streamparser/json@0.0.26 @scure/base@2.4.0
```

pattern を含む生成 module を使う application は、自身の `package.json` に `"re2js": "2.10.0"` を直接の実行時依存として宣言する。
生成器の推移的な依存の install に頼らない。
生成するのは TypeScript の source であり、consumer の package manifest ではない。
pattern のない module は RE2JS を import しない。
生成器も pattern の事前検査と定数の検証に RE2JS を使う。
`@eslint-community/regexpp` 4.12.3 は生成器だけが使う parser の依存であり、生成コードは import しない。

`Violation` や `Accepted` のように `contract.ts` の支援コードと同じ名前の契約の宣言は、その名前のまま export される。
代わりに支援コードの宣言が `$Violation`、`$Accepted<T>` のように `$` を前に付けた名前で export される。
`Error`、`Map`、`String` のように生成コードが使う JavaScript の global と同じ名前の宣言と、`AcceptedInput`、`Success`、`Rejection` で終わる名前の宣言は、宣言の方に `$` が付く。

### C#

生成する project は、[TypeModeling `v0.7.2`](https://github.com/YukiIto1999/typemodeling-dotnet/tree/v0.7.2) と [EffectSystem `v0.8.0`](https://github.com/YukiIto1999/effectsystem-dotnet/tree/v0.8.0) の source を参照する。
二つの checkout は `typemodeling-dotnet/` と `effectsystem-dotnet/` の名前で隣に並べる。
project の絶対 path は、利用側の `Directory.Build.props` に、MSBuild の property `TypeModelingProjectPath` と `EffectSystemProjectPath` として一度だけ書く。
`Directory.Build.props` は、MSBuild が各 project の directory から親へたどって最初に見つけた一つを自動で import する。
そのため、同じ tree の全 project に、同じ設定が届く。
利用側の `.csproj` だけに置いた property は参照先へ伝わらない。
生成する project は利用側の通常の project であり、analyzer への参照も props の import も自身では持たない。
その `Directory.Build.props` の下にある全ての C# project は、生成したものも手で書いたものも、その file が import する props から analyzer を受け取る。
そのため import は、project ごとには書かず、利用側の repository の root にある `Directory.Build.props` に一度だけ書く。
`csharp/Contract.Analysis.props` は、`TypeModelingProjectPath` が指す TypeModeling の checkout から `TypeModeling.Analysis.props` を import し、全ての C# project に `TypeModeling.Analyzers` を届ける。
analyzer の assembly は実行時の依存には含めない。
この file が足すのは生成した契約に固有のものだけで、`CS8509`、`CS8524`、`CS8655`、`CS8846`、`CS8847`、`TYPMOD021` をエラーにし、生成した global analyzer configuration で `TYPMOD021` を有効にする。
`/absolute/path` は二つの source checkout がある directory に、`generated` は生成出力の directory に置き換える。

```xml
<Project>
  <PropertyGroup>
    <TypeModelingProjectPath>/absolute/path/typemodeling-dotnet/src/TypeModeling/TypeModeling.csproj</TypeModelingProjectPath>
    <EffectSystemProjectPath>/absolute/path/effectsystem-dotnet/src/EffectSystem/EffectSystem.csproj</EffectSystemProjectPath>
    <GeneratedContractRoot>$(MSBuildThisFileDirectory)generated</GeneratedContractRoot>
  </PropertyGroup>
  <Import Project="$(GeneratedContractRoot)/csharp/Contract.Analysis.props" />
  <Import Project="$(GeneratedContractRoot)/csharp/Contract.EffectAnalysis.props" />
</Project>
```

利用側の `.csproj` は import を持たず、生成した project への参照だけを追加する。

```xml
<ItemGroup>
  <ProjectReference Include="$(GeneratedContractRoot)/csharp/types/Contract.Types.csproj" />
</ItemGroup>
```

`dotnet build` に property を渡す必要はない。
`Directory.Build.props` は生成出力の file を import するので、build の前に生成を終えておく。
生成出力を `Directory.Build.props` の directory の下に置くと、生成した project にも同じ設定が届く。
生成した project は自身では何も import しない。
出力をその tree の外に置くと、生成した project に `Directory.Build.props` が届かないので、依存の path を環境変数か `dotnet build` の `-p:` で渡した場合だけ build できる。
その出力には analyzer もエラーの方針も届かず、何も検査されない。
analyzer がないと、compiler は閉じた型に対して生成した switch に `CS8509` を報告するので、その build はこの警告を出し、`TreatWarningsAsErrors` では失敗する。
検査するには、生成した directory の上に、上の例と同じ二つの import を持つ `Directory.Build.props` を置く。
`Directory.Build.props` が複数の階層にあるときに MSBuild が使うのは、最も近い一つだけである。
上の階層の設定も使うには、近い file の先頭で `<Import Project="$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))" />` を import する。

types の単位だけを使う consumer では、`EffectSystemProjectPath` と `Contract.EffectAnalysis.props` の import を省ける。
`csharp/Contract.EffectAnalysis.props` は、`EffectSystemProjectPath` が指す EffectSystem の checkout から `EffectSystem.Analysis.props` を import して `EffectSystem.Analyzers` を届け、`CS8603` と、`EFFSYS001` から `EFFSYS015` のうち EffectSystem が廃止した `EFFSYS004` と `EFFSYS008` を除くものをエラーにする。
初期化していない `Effect` は `null` なので、effect の代わりに `default` を返す利用側のコードは `CS8603` で失敗する。
この設定が届く project では、`Effect` と関係のない、null になりうる戻り値も `CS8603` で失敗する。
compiler が `CS8603` を報告するのは、null 許容参照型を有効にした（`<Nullable>enable</Nullable>`）コードだけであり、`default!` には報告しない。
`Effect` を使う consumer は、上の例のとおり、`Contract.Analysis.props` の後にこの import を持つ。
どちらの import も、analyzer の assembly を実行時の依存には含めない。
生成した二つの file は、持ち主の props がそれまでに import されていない場合だけ import するので、`Directory.Build.props` が `TypeModeling.Analysis.props` や `EffectSystem.Analysis.props` を先に import していても、各 analyzer の取り込みは 1 回のままである。
analyzer が欠けるか止まると、build は持ち主の診断(`TYPMOD201` から `TYPMOD203`、`TYPMOD022`、`EFFSYS201`、`EFFSYS202`、`EFFSYS016`)で失敗する。
checkout の root に props がない場合は、project の path を指す property の名前を挙げたエラーで失敗する。
props が届かなかった project を solution の build で失敗させるには、持ち主の README が示す `Directory.Solution.targets` を置く。
閉じた型の switch は全 variant を列挙し、default・discard の arm を置かない。
生成する global analyzer configuration は `TYPMOD021` を有効にし、閉じた型に対する明示的な catchall arm を拒否する。
利用側にも `Contract.Analysis.props` を通して設定が届くため、新しい variant には明示的な case の追加が必要になる。
Effect を組み立てる method は deadline 引数を持たない。
composition root は、requirements と期限の診断先から `EffectRuntime` を構築し、`Deadline.FromBudget(timeProvider, budget)` で作った一つの `Deadline` を、期限超過時の failure factory と一緒に `Run` へ渡す。
native effect は `Try` と `Async` から同じ期限を受け取る。
IPC transport は `Deadline` と末尾の cancellation token を受け取り、HTTP transport は `ContractClient.DeadlineOption` の `HttpRequestOptionsKey<Deadline>` から期限を読む。
`Deadline` は自身の process の clock で残り時間を測るので、別の process へ送る IPC transport は `deadline.RemainingForRemoteCall()` を送り、受け取った host がその長さから `Deadline.FromBudget` で自身の期限を作る。
`IClientRequirements.Http` で `IHttpTransport`、`ServiceOrigin` で接続先を渡す。
native HTTP には、生成する `SocketsHttpTransport` を使える。
handler と接続 pool を所有し、host による設定の後に redirect を無効にする。
`HttpClient` の timeout や応答の buffering は加えない。
transport は host が破棄し、応答はそれを受け取った呼出し側が所有する。
設定の callback は handler を保持したり、後から変更したりしてはならない。
独自の transport にも、redirect を追わない同じ契約を求める。
配列は `ImmutableArray<T>` を内部に持つ nominal な immutable wrapper `<ArrayName>Codec.Value` になる。
codec の内部に型を置くため、契約の最上位名に新しい除外を設けない。
構造体の default 値は無効であり、factory が呼び出し側の collection をコピーして要素を検証する。
object、配列、union、provider default の走査には private な作業 stack を使い、深さは契約の JSON の深さの上限だけが縛る。
既定値を適用した後も子の共有を保ち、値が等しくても別の子は統合せず、変更のない子は再利用する。
支援コードの型 `Accepted<T>`、`Violation`、`UnknownProperty`、`ContractFailure`、`Presence<T>`、`ExactDecimal`、`CommunicationFailure` は、`<Namespace>.Provider` と `<Namespace>.Client` に並ぶ namespace `<Namespace>.Runtime` にあり、`using <Namespace>.Runtime;` で取り込む。
生成する project は `ImplicitUsings` を無効にし、framework と支援コードの名前をすべて修飾するので、契約の宣言は `Runtime`、`Provider`、`Client` 以外のどの名前も使える。
union の case が `Value`、`Create`、`Equals` などその record の member や、union 自身と同じ名前になると、emitter が variant の位置で報告するので、`@friendlyName` で別の名前を付ける。
object と provider の受理済み model は、再帰的な等価性や `with` による複製を持つ record ではなく、get-only property を持つ sealed class であり、等価性は参照で決まる。
配列の値は、不変な内部 storage の同一性で比較する。
union と outcome の record は網羅できる case を保つが、複合 payload の比較・hash・文字列化では object graph を再帰的にたどらない。
これらを wire 上の値の同値判定には使わず、値の構築と入出力には生成した factory と codec を使う。
JSON の受理では、未知の値の内部も含めて、重複名、先頭の BOM、不正な Unicode を拒否する。
有効な文字と数値の意味は保持する。
要求 body の大きさは操作が宣言した `@@httpBodyLimit` が、JSON の入れ子は契約の JSON の深さの上限が縛り、それ以外の入力サイズの制限と出力サイズの制限は host が所有する。

### Rust

生成する crate は、標準の `Result` と future を使い、取り消しには `tokio-util` の `CancellationToken` を使う。
server は host が所有し、要求ごとに `dispatch_http` か `dispatch_ipc` を呼んで、返された `ProviderFailure` を自分の応答へ対応付ける。
native HTTP の `ReqwestTransport` は、`ReqwestTransport::new(reqwest::Client::builder(), origin)?` で作る。
host が設定した builder に redirect を追わない方針を適用してから client を構築するため、構築済みの `reqwest::Client` は受け取らない。
IPC host は元の UTF-8 JSON `String` をそのまま `dispatch_ipc` へ渡し、生成した envelope の text を返す。
`IpcTransport` も同じ text の境界を使う。
Tauri command は汎用の JSON DOM ではなく文字列を受け取り、framework による先行 parse の深さ制限や数値の正規化を避ける。
再帰する値の構築、decode、encode、default、等価性、debug 表示、clone、解放は、値の深さに比例する呼出し stack を使わない。
不変な複合 payload を共有し、借用や clone で子孫の graph をコピーしない。
文字列と UTF-8 byte 列の decode は、未知の部分にある重複名も含め、前述の JSON wire profile を検査する。
生成した Rust README は、宣言の graph から求めた `recursion_limit` を consumer の各 crate root に指定する。
この compiler の許容量は実行時の JSON の深さとは別であり、依存先から継承されない。
生成型を所有する独立した binary や結合 test の root にも指定する。
types crate は codec の語彙 `Accepted`、`Binding`、`Diagnostic`、`ExactNumber`、`ValidationFailure`、`Violation` を `runtime` module に置き、crate root で `pub use runtime::*` として再公開する。
同じ名前の契約の宣言はこの glob による再公開より優先されるので、`<prefix>_types::Violation` は契約の宣言、`<prefix>_types::runtime::Violation` は codec の型を指す。
生成コードは標準 library を `::std` の path で参照するので、契約の宣言は `runtime`、`Self`、`Some`、`None`、`Ok`、`Err` 以外のどの名前も使える。
provider と client の crate は従来どおり transport crate を再公開し、`Instant` や `CommunicationFailure` のように transport の型と同じ名前の契約の宣言には `<prefix>_types` から届く。
manifest は architecture-standard の lint を持ち、Rust 1.94.0 以降の互換性のある compiler を要求する。
サポートの下限は固定した native 受入環境に合わせている。
edition の下限は、その compiler での動作を確認した値ではないため、サポートの下限にしない。
最低版の証明は、既存の Rust native の検証群を `RUST_CONTRACT_EXACT_MINIMUM=1` で一度だけ実行することであり、rustc と Cargo の両方が 1.94.0 そのものでなければ失敗する。
この検証群が、三つの固定契約の全依存単位を build し、公開した構築と codec の結果を観測する。
この指定のない通常の native build は、より新しい互換性のある compiler も受け入れる。

## 制限

次のものは、emitter が宣言の位置で報告し、何も生成しない。

| 制限                                                                                  | 対象                                             |
| ------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `unixTimestamp` の encoding                                                           | C#、Rust                                         |
| 下記の安全な共通 profile に含まれない `@pattern`                                      | Rust だけを生成する場合も含め、全言語            |
| 共通 profile 内の `@pattern`                                                          | Rust は `regex` に等価な表現がある場合だけ対応   |
| 共通 profile 内で、.NET の非 backtracking engine の見積りが 10000 を超える `@pattern` | C#                                               |
| boolean か bytes の scalar に付けた `@preserveLexical`                                | Rust                                             |
| 標準の九つの method 以外の HTTP method                                                | Rust                                             |
| 操作に付けた `@@writeBack`                                                            | Rust                                             |
| path・query・header に置いた nullable な引数                                          | 全言語                                           |
| nullable な raw binary の body                                                        | 全言語                                           |
| `const` か alias を経由して参照した、binary64 の範囲を越える相異なる二つの数値        | 全言語(TypeSpec 1.17 が元の綴りを公開しないため) |

要求 body 自体が bytes の場合は、bytes のまま送る。
JSON で運ぶ場合は、`model Upload { data: bytes; }` のように object の field に bytes を置く。
body は JSON になり、その field は宣言した wire encoding に従う。

`@@httpMultipart(op)` は、`"*"` の body の残りの引数を multipart/form-data で送り、引数ごとに wire 名を名前とする part を一つ置く。
`@filePart` の model はファイルの part で、`contentType` が part の Content-Type、`filename` が Content-Disposition の filename、`contents` が中身の bytes になる。Content-Type の無い part は `text/plain` として読む。
`@filePart` の model の配列は、要素ごとに同じ名前の part を一つずつ置き、ファイルが無いことは空の配列で表す。
scalar・literal・enum の引数は query の値と同じ綴りの `text/plain` の part に、それ以外の引数は `application/json` の part になる。
提供側は、どの引数も名指さない part を無視し、一つだけのはずの part の重複と壊れた form を form の位置で拒否する。
`@@httpMultipart(op, #{ pages: 20000000, note: 64000 })` は、名指した part の body をそれぞれその byte 数までに縛る。繰り返す part では要素ごとに効き、要素の数は配列の `@maxItems` が縛る。
生成した提供側は、どの言語でも、上限を越える part を handler の前に、part の位置(`/note` や `/pages/1`)の `maxBytes` の違反として拒否する。
form は他の body と同じく全体をメモリ上で読み書きし、stream を持たない。要求全体の大きさは後述の body の上限が縛る。
OpenAPI の投影はファイルの part を binary として述べ、`contentType` が文字列の literal か文字列の enum なら、part の `encoding.contentType` にその media type を宣言の順に並べる。契約駆動の道具は受け付ける media type だけを送れる。
同じ操作の IPC binding は引数を JSON で運び、ファイルの part の `contents` は base64 になる。
body の selector が `"*"` でないとき、`@@httpMultipart` を二度宣言したとき、part 名が引用符・backslash・制御文字を含むとき、text かファイルの part が nullable なとき、繰り返すファイルの part が optional か nullable なとき、`@filePart` の model が別の形のときは、宣言の位置で報告する。
part の上限は、どの part も名指さないとき(`unknown-part-limit`)と正の整数でないとき(`invalid-part-limit`)に報告する。

`@@httpBodyLimit(op, 4194304)` は操作の要求 body をその byte 数までに縛り、`@@httpBodyLimit(Namespace, 4194304)` は、より近い宣言を持たない namespace と配下の namespace の操作すべてを縛る。
生成した提供側は、どの言語でも、それより長い body を handler の前に根の位置の `maxBytes` の違反として拒否する。
C# と Rust の提供側は、body が上限を越えた時点で読むのを止める。
TypeScript の提供側は、宣言した `Content-Length` が上限を越える要求を、media type を確かめる前に、body を読まずに最初に拒否する。省略できる body の引数を持つ操作でも同じである。
その後、上限を host が供給する `RequestBodyReader` へ渡し、上限より長い body が返れば拒否する。
reader は、上限を越える byte が届いた時点で読むのを止め、読んだ byte をそのまま返さなければならない。返す配列は上限より長くなる。上限ちょうどに切り詰めて返す reader では、提供側は切り詰めた body を受け入れてしまう。
C# の提供側は上限を `<Operation>HttpRequestCodec.MaxBodyBytes` としても公開し、host は同じ値で transport を縛れる。
契約のすべての HTTP 操作が上限を宣言したときに限り、C# の型の assembly は、そのうち最大の値を `<Namespace>.Runtime.HttpRequestLimits.MaxBodyBytes` としても出力する。経路を選ぶ前に要求を中継する host のための値であり、上限を宣言しない HTTP 操作が一つでもあれば出力しない。
OpenAPI の投影は、上限を要求 body の `x-contract-max-body-bytes` として載せる。
同じ対象への二度の宣言(`duplicate-body-limit`)、正の整数でない値(`invalid-body-limit`)、body の上限を越える part の上限(`part-limit-exceeds-body-limit`)は報告する。どの操作も自身の宣言を持つために継がれない宣言も含め、すべての宣言を検査する。
`http` の publication を持たない操作に直接置いた上限は `unpublished-binding` として報告する。そのような操作が上限を宣言した namespace の中にあることは妨げない。

`@@jsonDepthLimit(Namespace, 64)` は、契約が decode するすべての JSON 文書で、配列と object の入れ子の深さを縛る。一番外側を 1 と数え、未知の項目と JSON の form の part も含む。
選んだ namespace か、宣言を持つ最も近い祖先の値を使う。
それより深い文書は、値に読み込む前に decode を止め、根の位置の `maxDepth` の違反として拒否する。文字列の中の括弧は数えない。
JSON の form の part と、受け取った path・query・header の引数は、その文字列を単独で数え、深すぎるものも名前の位置ではなく根の位置で拒否する。
IPC の結果の envelope は payload を根の一段下に持つので、上限より一段深い入れ子まで許す。それより深い結果を受け取った client は、根の位置の `maxDepth` を示す欠陥として報告する。
宣言が無ければ、上限は 64 とし、契約の型の値が届く最も深い入れ子がそれより深ければその深さとする。`@maxItems` が 0 の配列は、要素を持たない一段として数える。型より上の余裕は、後の送り手が深く入れ子にした未知の項目を受け入れるためにある。
64 は System.Text.Json の既定の `MaxDepth` と同じであり、宣言の無い契約は、既定の .NET の JSON reader が受け入れる入れ子を受け入れる。
再帰する型を持つ契約は、入れ子に最も深い位置が無いので、宣言を必須とする。
未知の項目も数えるので、後の版で入れ子がこの上限より深くなりうる契約は、その分の余裕を持つ上限を宣言する。
一つの namespace への二度の宣言(`duplicate-depth-limit`)、正の整数でない値(`invalid-depth-limit`)、再帰しない型の値の入れ子か、再帰する型の最小の値の入れ子(`model Tree { children: Tree[]; }` なら 2)より浅い値(`insufficient-depth-limit`)、再帰する型を持つ契約での宣言の欠落(`missing-depth-limit`)は報告する。

`@providerDefault` の中で入れ子にした binary64 の範囲を越える数値(`#{n: 9007199254740993}` など)は、emitter が動く前に TypeSpec 1.17 の compiler を停止させる。

### 安全な pattern の profile

`@pattern` は任意の機能であり、ECMAScript の Unicode (`u`) の意味を持つ、明示した部分集合だけに対応する。
他の flag は使わない。
この制限は TypeScript の生成部だけでなく、共通の記述 profile 全体に適用する。
Rust の engine で実行できる式でも、Rust だけを生成する前に拒否されることがある。
Rust と C# には、生成先固有の追加制限が残る。

対応するのは、Unicode scalar の literal と escape（正しく対になった surrogate escape を含む）、連結、空の選択肢を含む選択、通常・非捕捉・名前付きの group、および engine の compile 制限内の貪欲・非貪欲な `?`、`*`、`+`、回数指定である。
検証結果は真偽値だけなので、捕捉と捕捉名は除去する。
非 multiline の厳密な `^` と `$`、dot、文字 class と範囲、class の和集合と補集合（空 class とその否定を含む）、`\d`、`\D`、`\w`、`\W`、`\s`、`\S` にも対応する。
dot が除くのは LF、CR、U+2028、U+2029 だけであり、数字は ASCII の `0–9`、word 文字は ASCII の英字・数字・underscore である。
空白の集合は U+0009–000D、U+0020、U+00A0、U+1680、U+2000–200A、U+2028–2029、U+202F、U+205F、U+3000、U+FEFF に限り、大文字の escape は対応する集合の補集合を表す。
Unicode 正規化や暗黙の全文一致は行わない。
式 `a` は `"ba"` に一致し、`^a$` は `"a\n"` に一致しない。

後方参照、全ての先読み・後読み、文字 class 外の単語境界 assertion (`\b`、`\B`)、Unicode property escape、inline flag、孤立 surrogate の literal、および他の未対応構文は拒否する。
engine の compile 制限により、構文上は正しい `a{1001}` や `(a{40}){40}` も拒否する。
この制限は入力文字列の長さ制限ではない。
不正な構文は `invalid-pattern`、正しい構文でも未対応の式は宣言位置付きの `unsupported-pattern` となる。
これらは既定値の正規化・検証や有限値域の評価より前に判定し、選択した全出力の公開を止める。
TypeScript の直接 render も、同じ適格性検査に失敗した式を `typescript-pattern` として拒否する。

生成 TypeScript は元の文字列を同期的に RE2JS で照合する。
異なる pattern source ごとに生成 module 内で一度 compile し、全文一致の `.matches` ではなく `.test` を呼ぶ。
生成器が所有する既定値と literal・enum の値域検査も同じ安全な実行器を使い、いずれも契約に書かれた式を native `RegExp` で実行せず、そこへ fallback しない。
受理した固定の式に対する破局的なバックトラッキングを除く保証であり、任意に長い入力、多数の field、多数の式に対する総作業量の上限を保証するものではない。
`@@httpBodyLimit` の要求 body の上限と JSON の深さの上限を除く要求サイズの制限、scheduling、resource budget は host が所有する。
保証の境界は生成器が所有する profile と実行経路から始まる。
emitter の事前検査より前に、TypeSpec 1.19.0 の `@pattern` decorator は native `RegExp(pattern)` を構築して構文を調べ、元の source を保存する。
この decorator 自体は照合しない。
生成器が所有する照合を置き換えても、frontend の native 正規表現の parse はなくならず、任意の悪意ある compiler 入力に対する処理全体の resource 上限を保証するものではない。

生成 C# は元の文字列を、異なる pattern source ごとに `Wire` の static field で一度だけ構築した、`RegexOptions.NonBacktracking` の `Regex` で照合する。
照合は `IsMatch` による部分一致であり、`^` と `$` は `\A` と `\z` に翻訳するので、`^a$` は `"a\n"` に一致しない。
C# の直接 render も、共通 profile の適格性に失敗した式を `unsupported-csharp` として拒否する。
.NET の正規表現は UTF-16 の code unit を読むため、生成器は共通の構文木から式を翻訳し直し、literal と文字集合を、補助面を surrogate pair の選択肢で表す式にする。
pair は分割して一致させず、dot と補集合も一つの code point として読む。
孤立した surrogate を含む文字列は、pattern より前の code point の検査が `format` 違反として拒否するので、式が孤立した surrogate を読むことはない。
lazy の印は真偽値の判定を変えないので省く。
空の選択肢を持つ group は、他の選択肢の省略可能な group として書く。
.NET の木の簡約が `(?:a+|)+` の下限を落として空の入力を拒否するためである。
契約に書かれた式を backtracking の engine で実行せず、そこへ fallback しない。
受理した固定の式に対する破局的なバックトラッキングを除く保証であり、入力の長さ、field 数、式の数に対する総作業量の上限を保証するものではない。

.NET は非 backtracking engine の構築の前に automaton の大きさを見積もり、既定の上限 10000 を超える式では `NotSupportedException` を投げる。
生成器は同じ見積りの上界を求め、超える式を、宣言位置付きの `unsupported-csharp` として C# の生成だけで拒否する。
見積りは、counted repetition を展開して数えた literal と文字集合の数に 1 を足した値であり、式が `^` か `$` を含む場合はその 5 倍である。
BMP の literal と、補助面を含まない文字集合は 1、補助面の literal は 2 と数える。
補助面を含む文字集合は、BMP の部分があれば 1 と、補助面を表す surrogate pair の選択肢ごとに 2 を数え、dot は 3 になる。
`?` と `*` は本体を 1 回、`+` は 2 回、`{n}` と `{m,n}` は n 回、`{m,}` は m + 1 回数える。
このため `^.{666}$` と `^[a-z]{1000}$` は受理し、`^.{667}$` と `^(?:ab){1000}$` は拒否する。
.NET は選択肢の併合などで見積りを小さくすることがあるため、拒否する式の一部は .NET 自身なら構築できる。
host が AppContext の `REGEX_NONBACKTRACKING_MAX_AUTOMATA_SIZE` を既定の 10000 より小さくすると、受理した式の構築が失敗し得るので、下げてはならない。

値の種類を調べた後、その値の code point 長や UUID の検査に違反があれば、同じ値の pattern 検査を省ける。
その違反は残し、兄弟項目と独立した field の検証は続ける。
一つの値で失敗する全規則を列挙する保証はない。
pattern を実行して不一致だった場合は、引き続き `format` 違反となる。
pattern の検証にも共通の結果型を使う。
成功は受理した値と未知項目の診断を持ち、失敗は違反と検出済みの診断を保持して、部分的に受理した値を返さない。

内部モデルと JSON Schema・OpenAPI の投影には、翻訳後の RE2JS の式ではなく元の ECMAScript source を残す。
外部 schema validator の実行安全性はその利用側が所有し、生成 runtime の保証は引き継がれない。
browser や Tauri の互換性は、生成物と必要な依存を組み込んだ対象環境で確かめる。

IPC の binding は、host が供給する transport の上の要求と応答である。
fixture には、汎用の別 process 間 transport と、生成した TypeScript consumer から Rust の provider dispatch へ接続する[実 Tauri/Wry webview](./tests/fixtures/tauri/README.md)がある。
desktop fixture の対象は GTK3 と WebKitGTK 4.1 を使う Linux であり、Windows、macOS、mobile での受入を示すものではない。

## 検証

リポジトリの root で実行する `npm run verify:push` が受入の入口であり、`develop` へ統合する内容に対して、準備済みの開発環境で一度実行する。
この入口の成功が受入を決め、同じ入口を pre-push hook や CI で重ねて実行しない。
受入が判定するのは送る候補の HEAD の commit であり、作業木の未 commit の変更は含めない。
入口は HEAD を `.devenv/state/accept/` の下の受入専用の clone へ取り出してそこで走るため、受入の間も作業木で作業を続けられる。
リリースでは、`npm run verify:summary` がリリースする commit に同じ task graph を実行してから tag の要約を作り、その commit の受入を兼ねるため、先に `verify:push` を実行しない。
`verify:push` は、build・型・format・lint・lock file の既知の脆弱性・module 境界・Small の test、local compiler・公開処理の受入と、生成した TypeScript・C#・最小版の Rust・実 WebView の受入を確認する。
作業中は変更が触れた検査を実行し、`npm run verify` は言語ごとの受入を除いた受入の task を実行する。
検査は Nx の task graph の task であり、受入専用の clone は自身の内容 cache を持つため、受入は前回の受入から変わった task だけを実行する。
C#・Rust・実 WebView の受入は入力が workspace 外へ及ぶため毎回実行し、build の増分処理は native の build tool に委ねる。
必要な tool がなければ skip ではなく失敗する。
C# の依存準備では、オンラインで package の依存を監査し、隔離した受入で照合する hash を記録する。
受入専用の clone は準備の入力が変わったときに準備と監査をやり直し、この記録は監査時点の情報であるため、release の検証では `npm run verify:summary` が監査をやり直す。
`npm run audit:registry` は、変更の有無と無関係に、利用者が解決する版がまだ registry にあるかをオンラインで確かめる。
対象は、生成した `Cargo.toml` が完全一致で固定する crate、上記の版で入れる生成した TypeScript の実行時の npm package、最後の監査が記録した C# の source 依存の NuGet の閉包である。
yank、deprecate、unpublish、unlist された版、registry に無い版で失敗し、registry へ接続できないときも失敗する。
受入はこの照合を含めず、保守者の開発機が毎日実行し、`npm run verify:summary` が release の検証の前に実行する。
`npm test` は build を作り直し、cache の結果を使わず全 test collection を size 別 runner で実行する。
この入口は受入ではなく、cache の鍵が入力を漏らしている疑いがあるときに使う。
同じ一式を重複して実行する `verify:full` の別名は置かない。
準備・test の size と sandbox 化した runner・task graph と cache の入力・資源上限は、[CONTRIBUTING](./CONTRIBUTING.md#検証) に記載する。

## 貢献と脆弱性の報告

開発の規則は [CONTRIBUTING.md](./CONTRIBUTING.md)、リリースごとの変更は [CHANGELOG.md](./CHANGELOG.md)（英語）にある。
脆弱性は公開の issue に書かず、[SECURITY.md](./SECURITY.md#セキュリティポリシー) の方法で報告する。

## アーキテクチャの標準

アーキテクチャの標準は [architecture-standard](https://github.com/YukiIto1999/architecture-standard) にある。
準拠の基準は、常に現在の標準本文である。
適用は、標準の README の「適用のしかた」に従う。
現在の契約と読者向け文書の入口は、この README にある。

### システムの性質

値は、標準の README の前提の語彙で書く。

- 利用者: 不特定多数
- 権限の差: なし
- UI: ターミナル
- ロケール: 一つ
- 配布: する
- アクセス元: 同じマシン
- 呼び出し元: 同じプロセスだけ
- 実行形態: 都度起動
- 永続データ: 作り直せる
- 正本の所在: システム外
- 保存義務: なし
- 個人情報: なし
- 法令や契約の要求: なし
- 外部の利用者: いる
- 可用性の合意: なし
- 同時更新: なし
- 寿命: 継続する
- AI モデル: なし
- 金額: 扱わない
- 在庫: 扱わない

Contract Generator は、TypeSpec の compiler の `tsp` が一回の compile ごとに自分のプロセスへ読み込む emitter で、公開リポジトリのリリースタグで配る。
UI は、`tsp` が emitter の診断を表示するターミナルである。
扱う状態の正本は、利用側の契約のソースである。
生成したファイルは compile し直せば作り直せ、一つの出力先は同時に一つの生成だけが使う。
常駐するサービスと分ける顧客を持たないので、計画停止とテナントの値を持たない。

## ライセンス

MIT
