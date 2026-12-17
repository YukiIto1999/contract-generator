# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- `@httpApiKeyAuth(location, name)` and `@httpBearerAuth` name a credential scheme on an empty model, and `@@httpSecurity(op, ...schemes)` declares one set of credentials that satisfies an HTTP route; each application adds an alternative, and one without schemes admits a request without credentials. The OpenAPI projection lists the alternatives as the operation's `security` and each named scheme once under `components.securitySchemes`. Generated clients and providers are unchanged: they neither send nor verify credentials. A model without exactly one scheme, a scheme with properties, a header or cookie name that is not an HTTP token, and a repeated scheme or alternative are rejected at generation.

### Changed

- The OpenAPI projection of a multipart file part whose `contentType` is a string literal or an enum of strings now lists those media types, in declaration order, as the part's `encoding.contentType`. A contract-driven fuzzer such as Schemathesis then sends only media types the provider accepts, instead of arbitrary ones that the provider correctly rejects. A file part with an open string `contentType` is projected as before. Generated code is unchanged.

### Fixed

- The OpenAPI projection of a repeated multipart file part now carries the `@minItems` and `@maxItems` declared on the parameter and on its array type, taking the tighter bound where both declare one. It dropped them, so a contract-driven fuzzer sent part lists outside the declared bounds and reported their rejection as a failure. Generated code is unchanged.

## 0.3.0 - 2026-12-16

### Changed

- Breaking: the emitter requires `@typespec/compiler` 1.19.0 instead of 1.17.0 as its exact peer dependency. Compiler 1.17.0 installs `tar` 7.5.22, which has known path traversal and file overwrite vulnerabilities fixed only in `tar` 8; 1.19.0 installs `tar` 8. Consumers update their `@typespec/compiler` to 1.19.0. The generated code is unchanged. A `typeref(...)` value, which compiler 1.19.0 adds behind its `typeref` feature, is reported as `unsupported-default` when used as a provider default.

## 0.2.0 - 2026-12-15

### Added

- `@generic` on a model template additionally exports the template as one read-only TypeScript generic type, such as `Page<T>`, that every generated instance is assignable to. C# and Rust output is unchanged.
- `npm run audit:registry` checks, independently of any change, that every version consumers resolve is still offered: the exact crate pins of generated Rust, the npm runtime packages of generated TypeScript, and the audited NuGet closure of the C# source dependencies. Yanked, deprecated, unpublished, unlisted and missing versions fail it, as does an unreachable registry. The maintainer's workstation runs it daily, and `npm run verify:summary` runs it before release verification, so a pin withdrawn after it was chosen, as `serde` 1.0.229 was, no longer goes unnoticed until a consumer fails to resolve it.
- `@@httpMultipart(op)` sends the remaining parameters of a `"*"` HTTP body as multipart/form-data in TypeScript, C# and Rust, one part per parameter, and `@filePart` marks a model of `contentType`, optional `filename` and base64 `contents` as a file part; an array of such models is a repeated part. The generated provider reads forms that browsers send, and the generated client writes forms that standard readers recover. The OpenAPI projection describes the body as `multipart/form-data`.
- `@@httpMultipart(op, #{ part: maxBytes })` limits the body of each part, or of each element of a repeated part, and the generated providers in TypeScript, C# and Rust reject a larger part as invalid input with the rule `maxBytes` at its position before the handler runs.
- An outcome whose whole payload is `ContractGenerator.StreamedFile` streams a binary file as the HTTP response body in TypeScript and C#: the handler returns a Content-Type within the result's media range, such as `image/*`, an optional filename and a stream; the provider sends the filename in Content-Disposition, and the client returns the file before reading its body. Rust and IPC bindings report it at generation. The OpenAPI projection describes the result as binary.
- `@friendlyName` names a template instance in every language, as in `@friendlyName("{name}Page", T)` giving `ItemPage` for `Page<Item>`, instead of the joined name `PageItem`.
- `@constant` on a model that extends a base model publishes it as one named value of the base model instead of a type: an exported `const` in TypeScript, a field of the static class `ContractConstants` in C#, and an associated function of the base type in Rust. Its properties are literals, enum members or tuples of them, completed by the base model's reader.
- Every enum lists its members in declaration order: `members` in TypeScript, `Members` in C#, and `MEMBERS` in Rust.
- A placeholder route and a literal route of the same shape, such as `GET /runs/{id}` with a UUID `id` and `GET /runs/summary`, are accepted when the placeholder's UUID format, pattern, length or integer type provably rejects the literal. They were rejected as `ambiguous-http-route` regardless of the placeholder's type. An unconstrained string placeholder still collides with any literal. Generated providers in every language now try a literal segment before a placeholder at the first position where two routes differ, instead of following the operation name order, so the literal route serves its own path.
- `@friendlyName` on a discriminated union variant names its case in every language while the wire tag stays the same, so `@friendlyName("Literal")` on the `value` variant of `MatchPolicy` gives the C# case `MatchPolicy.Literal`, the Rust variant `MatchPolicyCase::Literal` and the TypeScript type `MatchPolicyLiteralVariant`. The emitter reports a case that conflicts with a generated member at the variant and suggests this decorator.

### Fixed

- `package.json` and `package-lock.json` declare the latest released version, 0.1.1, instead of 0.1.0. A consumer installing the `v0.1.1` tag still records 0.1.0, because the tag is not moved.
- Generated Rust manifests pin `serde` 1.0.230 instead of 1.0.229, which crates.io yanked; Cargo refused to resolve generated crates under the earlier exact pin. Consumers regenerate and update their `Cargo.lock`.

### Changed

- Breaking: a contract declaration keeps its name in every language even when the generated support code uses the same name, such as `Violation`, `Accepted`, `Result`, `State` or `Handler`, which the emitter used to reject or rename.
- Breaking for C#: the support types `Accepted<T>`, `Violation`, `UnknownProperty`, `ContractFailure`, `Presence<T>`, `ExactDecimal` and `CommunicationFailure` move from `<Namespace>` to `<Namespace>.Runtime`; add `using <Namespace>.Runtime;` where a consumer names them. The generated projects disable `ImplicitUsings` and qualify every framework name, so only `Runtime`, `Provider` and `Client` remain reserved declaration names.
- Breaking for Rust: the types crate keeps `Accepted`, `Binding`, `Diagnostic`, `ExactNumber`, `ValidationFailure` and `Violation` in its `runtime` module and re-exports them at the crate root with `pub use runtime::*`. A contract declaration of the same name takes precedence at the crate root, where the codec type stays reachable as `<prefix>_types::runtime::<Name>`. Only `runtime`, `Self`, `Some`, `None`, `Ok` and `Err` remain reserved declaration names.
- Breaking for TypeScript: a contract declaration named like a support declaration of `contract.ts` is exported under its own name instead of `$`-prefixed, and the support declaration is exported `$`-prefixed instead, as `$Violation` and `$Accepted<T>`.
- The whole-run ceiling of `verify:push`, `verify:summary` and `npm test` is 3600 seconds instead of 1200, so an acceptance that shares the CPU with other builds and tests is no longer stopped partway; the ceiling still stops a run that does not end.
- `verify:push` and `verify:summary` accept the commit to send, HEAD, in a dedicated worktree under `.devenv/state/accept/` instead of the working tree, so uncommitted changes never enter an acceptance and editing may continue while it runs. That worktree installs npm dependencies and prepares and audits the native sources when their inputs change, keeps its own Nx cache, and shares the working tree's Rust target. `verify:summary` audits the native packages online again and writes the tag text to that worktree's `work/verification/release-summary.txt`.
- The generated C# projects are built and tested against TypeModeling `v0.5.0` and EffectSystem `v0.6.0`, which the development shell pins and the README names, instead of TypeModeling `v0.4.0` and EffectSystem `v0.4.0`. The generated code is unchanged.

## 0.1.1 - 2026-12-09

### Fixed

- Generated TypeScript preserves the exact reason of a host cancellation, including a `TypeError`, without reclassifying an unrelated asynchronous `TypeError` after abort. Other asynchronous `TypeError` rejections remain communication failures; synchronous throws, unusable-body failures and other defects remain unchanged. Custom fetchers must follow native Fetch's rejection contract.
- Generated TypeScript's `createFetchTransport` rejects with the host's abort reason when WebKitGTK settles a response body read that the host aborted with its own `AbortError`, instead of rethrowing that `AbortError`. An `AbortError` while the signal is not aborted stays a defect.
- Generated Rust providers observe host cancellation while the HTTP request body is still arriving and return `ProviderFailure::Cancelled`. A body failure after cancellation is no longer `ProviderFailure::Communication`.
- The README and the specification no longer state that every language returns cancellation as a typed provider result. They state the terminal outcome of each language: Rust's `Cancelled` variants, C#'s `EffectExit.Canceled`, and the TypeScript rejection with the abort reason that the caller's Effect runtime owns.
- Generated Rust keeps exact numeric tokens as their original text instead of constructing `serde_json::Number` through `Number::from_string_unchecked`, a hidden API that `serde_json` 1.0.157 no longer exposes. Accepted values, spellings and errors are unchanged; the `Debug` output of `ExactNumber` shows the token as a quoted string.

### Changed

- The README and the specification state that the JSON Schema and OpenAPI projections come from the interpreted contract, carry the profile's HTTP binding and per-binding encodings, and are not replaced by the output of the official TypeSpec emitters, which do not read those declarations.
- Verification runs as an Nx task graph (`nx.json`, `project.json`) with the exactly pinned `nx` 24.0.6. Its content cache replaces the custom per-check receipts, cache keys, planner and attempt log. `verify`, `verify:push` and `npm test` keep their names; `npm test` bypasses caching. C#, Rust, WebView and source-inventory architecture checks run every time, while other declared `verify` and TypeScript tasks can reuse results. Native incremental compilation remains with MSBuild and Cargo. `verify:summary` runs the bounded `verify-summary` graph target and writes the tag text to `work/verification/release-summary.txt`, rather than standard output.
- `verify:push` is the single acceptance run before merging into `develop` or releasing; the documentation no longer describes a pre-push hook that runs it. Cache keys identify Node by its version and executable path instead of the whole `PATH`, so entering the development shell from another terminal reuses cached results. The development shell supplies `bwrap` for the Medium runner. Verification judges outside the test directories are declared with the `judge` attribute in `.gitattributes`.
- A focused run, `node scripts/verification/run-suite.ts <collection> <module>...`, executes the chosen modules in the collection's sandbox and is checked for what it ran, without claiming the whole collection or writing its report.
- A whole-collection attempt removes its previous report before environment setup or isolation preflight, so a failed preflight cannot leave that collection's old success report behind.

### Security

- Generated Rust manifests pin `serde_json` 1.0.157, `tokio` 1.54.1 and `url` 2.5.9 instead of 1.0.151, 1.53.1 and 2.5.8. The earlier pins carried RUSTSEC-2026-0649, RUSTSEC-2026-0650 and RUSTSEC-2026-0659 (`serde_json`), RUSTSEC-2026-0386 (`tokio`) and RUSTSEC-2026-0592 (`url`). Direct dependency versions remain exact; consumers regenerate and update their `Cargo.lock`.

## 0.1.0 - 2026-11-16

First release.

### Added

- TypeSpec authoring profile for public operations, named outcomes, nominal roles, provider defaults, and HTTP and IPC bindings.
- C#, Rust, and TypeScript generation of public types, validated construction, codecs, provider acceptance and dispatch, and HTTP and IPC consumers.
- Reference projections to JSON Schema, OpenAPI, and Markdown.
- Output publication that replaces the whole generated tree, refuses unowned or hand-edited output, restores the previous output when an earlier replacement was interrupted, and has a read-only drift check. Concurrent generators refuse ownership conflicts rather than racing output replacement or recovering an active publisher's backup; read-only checks do not acquire ownership, and abandoned ownership requires verified manual recovery.
- A real Linux Tauri/Wry webview acceptance fixture connects generated TypeScript consumers to generated Rust provider dispatch, including provider defaults, declared rejection, invalid wire input, state preservation, cancellation, and orderly shutdown.
- `@pattern` accepts only the safe common ECMAScript Unicode subset documented in the READMEs and specification. A pattern that Rust's engine could execute is still rejected when it lies outside that subset, even for Rust-only generation; Rust and C# retain their additional target restrictions. Unsupported source blocks all selected outputs rather than silently weakening validation.
- C# generation of `@pattern` for the safe common profile. Generated C# matches with a `RegexOptions.NonBacktracking` `Regex` over a translation that spells supplementary planes as surrogate pairs, and passes the same cross-language membership vector as TypeScript. The generator rejects, for C# only, a pattern whose estimated .NET automaton exceeds the engine's default limit of 10000 nodes (`^.{667}$`, for example), and the README states the estimate.
- Applications consuming pattern-bearing TypeScript modules declare the exact direct runtime dependency `"re2js": "2.10.0"`; the generator's transitive dependency is not sufficient. Pattern-free modules do not import it, and `@eslint-community/regexpp` 4.12.3 is generator-only.
- Generated TypeScript codecs use stack-safe synchronous construction, decoding, provider defaults, and encoding without a contract-level nesting limit. Exact numeric support comes from `lossless-json`; complete-document parsing additionally requires `@streamparser/json` 0.0.26.
- TypeScript construction, decoding, wire acceptance, and provider acceptance return `BoundaryRejection` with separate `violations` and `diagnostics` collections; failed inputs retain unknown-member observations without their values. Encoding and wire projection return a violation-array error type.
- JSON acceptance rejects duplicate object member names even when values match, leading BOMs at both text and byte entrypoints, invalid UTF-8, and unpaired UTF-16 surrogates. Embedded U+FEFF, well-formed characters, and exact numeric spellings remain unchanged.
- C# object and provider-accepted models are sealed get-only classes with reference equality; arrays are nominal immutable `<ArrayName>Codec.Value` wrappers with an invalid default state, constructed through the generated factories. Codecs, defaults, and composite value observations are stack-safe without a contract depth quota.
- C# provider-default dispatch uses exhaustive switch expressions. Default application reuses each completed shared child without merging distinct equal-valued children or unfolding a shared DAG into a tree; unchanged inputs keep their identity.
- Generated C# projects use exhaustive closed-type switches and ship `csharp/Contract.Analysis.props` and `csharp/Contract.EffectAnalysis.props`. A consumer writes the dependency paths and imports both once, in its repository's `Directory.Build.props`. The first imports the analysis props that TypeModeling owns, so omitted variants fail compilation without adding analyzer assemblies to runtime dependencies. The second imports the analysis props that EffectSystem owns and makes its usage diagnostics errors, including `EFFSYS014` and `EFFSYS015`, which reject a competing deadline timer or replacement of an incoming deadline at native consumer compilation.
- Generated C# projects declare no analyzer reference and import no props, so output outside the consumer's tree builds with `CS8509` warnings and is not analyzed unless a `Directory.Build.props` above it imports the same files.
- Rust IPC dispatch and transport exchange complete JSON `String` values and expose no parser DOM, so the original text passes through host and Tauri boundaries without being parsed first. Recursive values use immutable shared ownership with stack-safe codecs, defaults, equality, debugging, cloning, and destruction; the generated README specifies the separate declaration-derived compiler recursion allowance required in consumer crate roots.
- C# HTTP clients take an `IHttpTransport` as `IClientRequirements.Http`; use the generated `SocketsHttpTransport`, or implement the same no-redirect contract. Rust `ReqwestTransport::new` accepts a host-configured `reqwest::ClientBuilder` and returns `Result`. Both native adapters apply the no-redirect policy after host configuration, so a host-supplied configuration cannot re-enable redirects.
- Generated Rust manifests require 1.94.0, the pinned native acceptance compiler. The native Rust acceptance collection proves the exact minimum when run with `RUST_CONTRACT_EXACT_MINIMUM=1`, while general native builds allow newer compatible compilers.
- The emitter bundle keeps its declared runtime dependencies external, so it embeds no third-party code without its license notices. The generated TypeScript parser is a direct consumer dependency, not an emitter runtime dependency.
- Verification is split into fast commit acceptance (`verify`) and evidence-reusing native push acceptance (`verify:push`), with exhaustive test classification, Small and Medium tests run in network-, process-, and filesystem-restricted runners, a required-tool failure that fails the run rather than skipping a native test, and whole-tier resource ceilings.
- Native verification retains Nix host-target wrapper markers along with compiler and linker flags, so sanitized Medium runners resolve the same native libraries as the pinned development shell.
- Native C# preparation audits the dependency package graph online, checks NuGet's reported audited-project counts, and records exact package versions and archive hashes. Isolated per-fixture restores rely on that point-in-time audit only when every resolved package matches it; unavailable or incomplete audits, advisories, suppressed audit settings, and unaudited packages fail, so no restore depends on an expiring ambient HTTP cache. Release preparation refreshes the audit before acceptance.
- `npm run verify:summary` prints the recorded `verify:push` evidence for a release commit, so an annotated release tag carries the commit, toolchain, check results, and per-collection test and module counts.

### Security

- Generated TypeScript pattern checks and generator-owned default and finite-domain checks use synchronous RE2JS execution after exact, fail-closed subset translation, with no native authored-pattern matching or fallback. This removes catastrophic backtracking for a fixed admitted pattern, not unbounded total work across arbitrary input sizes or schemas. Before emitter preflight, TypeSpec 1.17.0's `@pattern` decorator still constructs native `RegExp(pattern)` for syntax checking without matching; frontend parsing and host resource budgets remain outside this guarantee.
- Same-value codepoint-length or UUID failures can skip that value's pattern check while retaining those violations and continuing independent fields. Pattern mismatches remain `format` violations; exhaustive same-value violations are not promised, and pattern validation uses the common boundary rejection type.
- Original pattern source remains in the internal model and schema projections. External validators own their execution safety; adopting this engine does not establish actual browser or Tauri integration verification.
- Generated C#, Rust and TypeScript keep contract descriptions, wire names, discriminator tags and string values as data: no line end or control character in a description or tag can leave its documentation comment or add code to the generated source, characters that XML or a comment cannot hold and the Unicode direction controls are spelled `\u{XXXX}` in documentation and escaped in literals, C# string literals escape NEL, LS and PS, Rust string literals keep text such as `\u0041` and the backspace and form-feed characters exactly, and the generated Rust crates run no doctests, so a fenced code block in a description is never compiled or executed.
  Rust HTTP placement structs use the same documentation escaping for encoded JSON member names.
- Generated HTTP clients in all three languages return a communication failure before sending when a path value is empty, `.` or `..`, or when a header value holds a control character other than a horizontal tab, and they never send a request outside the configured origin.
- Header checks in TypeScript precede `Headers` normalization, so leading LF and trailing CRLF cannot disappear before validation. All bundled HTTP transports refuse redirects, including same-origin redirects; generated clients classify 3xx and browser opaque redirects as contract defects.
- Route templates with an empty segment other than a trailing slash, a `.` or `..` segment in any percent-encoded spelling, a backslash, or a placeholder that does not fill a whole segment are rejected at generation.
