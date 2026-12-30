[English](README.md) | [日本語](README.ja.md)

# Contract Generator

Contract Generator is a TypeSpec emitter that turns one public contract into C#, Rust, and TypeScript code that keeps the contract's meaning.
For each language it generates the public types, validated construction, codecs, the provider-side acceptance and dispatch, and the consumer-side communication for HTTP and for an IPC transport supplied by the host.
This README is for developers who author a contract and use the generated code in their projects.

## What it guarantees

| Area          | Guarantee                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Roles         | Scalars marked `@distinct` become types that cannot be assigned to each other, and an alias stays the same type                                 |
| Values        | Lengths count Unicode code points, integers beyond ±(2^53−1) and long decimals keep their value, and date-times keep their precision and offset |
| Presence      | A missing field, an explicit `null`, and a TypeScript `undefined` are three different inputs                                                    |
| Construction  | Local construction and wire decoding share one completion step and return either an accepted value or violations with a position and a rule     |
| Unknown input | An unknown object field is accepted and reported by position and name, its value is dropped, and an unknown variant is rejected                 |
| Defaults      | Only the provider applies a default, to an omitted field, for HTTP, IPC, and direct calls alike                                                 |
| Results       | A response is selected by status, media type, and declared headers before its body is decoded                                                   |
| Failures      | A declared rejection, a contract mismatch, a communication failure, and a cancellation stay separate                                            |
| Output        | Either every selected language is generated or the previous output stays untouched, and the same input gives the same bytes                     |

[spec.md](./spec.md) states these as acceptance conditions.

## Installation

Check out the repository into the same workspace, install its dependencies, and build it.
The package is not published to a registry.

```sh
npm ci
npm run build
```

It requires Node 24.11 or later within 24.x, or Node 26 or later, and `@typespec/compiler` 1.19.0.

## Authoring a contract

Import the profile and declare the contract in one namespace.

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

An operation returns a named union marked `@outcomes`, and a payload model marked `@error` makes its outcome a declared rejection.
A successful outcome maps to a 2xx status and a declared rejection to a 4xx or 5xx status.

| Decorator                                                 | Meaning                                                                                                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `@distinct`                                               | The scalar is a separate nominal role                                                                                      |
| `@generic`                                                | The model template is also published as one generic type where the language has structural generics                        |
| `@constant`                                               | The model is published as one named value of the model it extends, not as a type                                           |
| `@friendlyName(name, ...)`                                | The TypeSpec decorator names a template instance or a union variant's case, not its wire tag                               |
| `@preserveLexical`                                        | The scalar keeps its source spelling in addition to its value                                                              |
| `@outcomes`                                               | The union lists the results of an operation                                                                                |
| `@providerDefault(value)`                                 | The provider uses the value when the optional field is omitted                                                             |
| `@@publish(op, #["http", "ipc"])`                         | The operation must be generated for every listed binding                                                                   |
| `@@httpBinding(op, method, path, body?)`                  | The route, with `body` as a parameter name, `"*"` for the remaining parameters, or `"-"` for no body                       |
| `@@httpMultipart(op)`                                     | The `"*"` body is multipart/form-data with one part per remaining parameter                                                |
| `@@httpBodyLimit(target, maxBytes)`                       | The largest accepted request body of an operation, or of every operation in a namespace without a nearer declaration       |
| `@@jsonDepthLimit(namespace, maxDepth)`                   | The deepest accepted nesting of JSON arrays and objects in every document the contract decodes                             |
| `@filePart`                                               | The model is a file part: `contentType`, optional `filename`, and base64 `contents`                                        |
| `@@httpParameter(op, parameter, location, wireName)`      | A scalar parameter placed in `path`, `query`, or `header`                                                                  |
| `@@httpResult(op, outcome, status, mediaType?, headers?)` | The status, media type, and exact header values that identify one outcome                                                  |
| `@httpApiKeyAuth(location, name)`                         | The empty model names a credential scheme: a key in a `header`, `query`, or `cookie`                                       |
| `@httpBearerAuth`                                         | The empty model names a bearer token credential scheme                                                                     |
| `@@httpSecurity(op, ...schemes)`                          | One set of credentials that satisfies the route; each application adds an alternative, and no schemes means no credentials |
| `@@ipcBinding(op, command)`                               | The command name passed to the host transport                                                                              |
| `@@ipcResult(op, outcome, tag)`                           | The response tag that identifies one outcome                                                                               |
| `@@writeBack(op, ...sources)`                             | The input is rebuilt from results of the sources, so it is not sent once one of them carried unknown members               |
| `@@bindingEncoding(target, binding, encoding)`            | The wire encoding for one binding only                                                                                     |

Every instance of a model template, such as `Page<Item>`, is generated as its own named declaration with its own codec.
Without `@friendlyName` its name joins the template and argument names, as in `PageItem`.
With `@generic` on the template, TypeScript also exports the template as a read-only generic type, such as `Page<T>`, that every instance is assignable to, so a function written once over `Page<T>` reads every instance.
The generic type has no codec: decode through an instance's codec.
C# and Rust generate the instances only, because their types are nominal.
A `@generic` field must be a template parameter, a named declaration, an array of one, or a union of one with `null`; the emitter reports any other field at its declaration.

The case of a discriminated union variant is named after its tag, so the `value` variant of `MatchPolicy` is the case `Value`, the Rust variant `MatchPolicyCase::Value` and the TypeScript type `MatchPolicyValueVariant`.
`@friendlyName("Literal")` on the variant names the case `Literal` in every language while the wire tag stays `value`; use it when a case name conflicts with a generated member, which the emitter reports at the variant.

A declaration keeps its contract name even when the generated support code uses the same name, as `Violation`, `Accepted`, `Result`, `State` and `Handler` do.
Each language section below states where the support code then lives and the few names that remain reserved.

A scalar marked `@distinct` is a branded type in TypeScript, its own struct in C#, and a newtype struct in Rust, so two identities over the same representation cannot be mixed up.
Its value is made only through the scalar's `create` or `decode`, which validate the declared constraints.

A model marked `@constant` extends a base model and fixes each property to a literal, an enum member, or a tuple of them.
It generates no type of its own: TypeScript exports `const GenerateContentEngineFamily: EngineFamilyDeclaration`, C# a static readonly field of the static class `ContractConstants`, and Rust an associated function `EngineFamilyDeclaration::generate_content_engine_family()`.
Each value is completed by the base model's reader, so it satisfies the base model's constraints, and the profile rejects a property that is not a literal, an enum member or a tuple of them.
Every enum also lists its members in declaration order: `ProfileKind.members` in TypeScript, `ProfileKind.Members` (an `ImmutableArray`) in C#, and `ProfileKind::MEMBERS` in Rust.

The built-in constraints, `@doc`, `@encode`, `@discriminator` on models, and `@discriminated` on unions keep their TypeSpec meaning.
Write a default with `@providerDefault`, because a built-in `= value` default is rejected.
Write a header selector key that is not a plain identifier in backticks, as in ``#{`x-kind`: "a"}``.

A route is an absolute path of nonempty segments that are neither `.` nor `..`.
A percent-encoded spelling of either dot segment is rejected too.
An empty segment is allowed only as a trailing slash, and a placeholder fills a whole segment.
Two routes of one method that can match the same path are rejected as `ambiguous-http-route`.
They are distinct when, at the first segment where one has a literal and the other a placeholder, the placeholder's scalar provably rejects the percent-decoded literal: a string through its UUID `@format`, `@pattern`, or length, or an integer type because the literal has no ASCII digit.
So `GET /runs/{id}` with a UUID `id` and `GET /runs/summary` coexist, while an unconstrained `string` placeholder still collides with any literal.
Generated providers try a literal segment before a placeholder at the first position where two routes differ, so the literal route serves its own path.
A generated client never sends a request outside the configured origin.
Redirects are never followed, including redirects to the same origin; a 3xx response is undeclared and becomes a contract defect. The bundled transports enforce this policy, and custom transports must preserve it.
A path value that is empty, `.`, or `..`, or a header value with a control character other than a horizontal tab, has no wire form, so the call returns a communication failure before anything is sent.
Header validation examines the original text before the platform can trim it.

## Generating

Name the emitter by its checkout path and key its options by the package name.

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

| Option                     | Required                   | Meaning                                                                    |
| -------------------------- | -------------------------- | -------------------------------------------------------------------------- |
| `namespace`                | Yes                        | The public namespace to generate                                           |
| `targets`                  | Yes                        | The languages that must all succeed                                        |
| `typescript-effect-module` | With TypeScript operations | The module that exports `Effect` and `deferEffect`                         |
| `csharp-namespace`         | No                         | The C# namespace, which defaults to the contract namespace                 |
| `rust-crate-prefix`        | No                         | The prefix of the Rust crate names                                         |
| `check`                    | No                         | Compare with the published output and fail on a difference without writing |

The emitter owns its output directory.
It refuses a directory that it did not generate and a generated file that was edited by hand.
Publication excludes other cooperating generators with a sibling `.<output>.contract-generator.lock` ownership marker.
A competing generation or drift check fails with `output-conflict`; it does not wait or take over ownership.
Replacement moves the old tree aside before installing the new one, so readers outside this protocol can observe a missing directory between the two moves.
This is not an atomic swap or a power-loss durability guarantee.
Normal completion releases ownership, but a killed process can leave the marker and its previous output behind.
The emitter reports this conflict without deleting the marker; recovery requires confirming that no owner remains and preserving any reported backup before removing the abandoned marker.
With exclusive ownership and a missing output, a normal generation restores a single verified, unmodified previous tree before continuing.
Run it with `check: true` in the verification entry of the consuming repository to detect drift without creating ownership or recovering interrupted output.

## Output

| Path                                                               | Content                                                                                                                                                          |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typescript/contract.ts`                                           | Types, construction, and codecs using `ts-results-es`, `lossless-json`, `@streamparser/json` 0.0.26, `@scure/base`, and, only when patterns are present, `re2js` |
| `typescript/provider.ts`, `typescript/client.ts`                   | Handler interfaces with dispatch, and HTTP and IPC clients                                                                                                       |
| `csharp/types/`, `csharp/provider/`, `csharp/client/`              | Three projects, of which the types project references TypeModeling only                                                                                          |
| `rust/types/`, `rust/transport/`, `rust/provider/`, `rust/client/` | Four crates, of which the types crate has no HTTP or async-runtime dependency                                                                                    |
| `schemas/`, `http/openapi.json`, `docs/reference.md`               | Reference projections that are not complete validation schemas and are not inputs to generation                                                                  |

The reference projections come from the same interpreted contract as the generated code, so they carry the HTTP binding and the per-binding encodings that the profile declares.
The official `@typespec/openapi3` and `@typespec/json-schema` emitters do not read those declarations: they can run beside this emitter on the same contract, but their output describes a different HTTP surface and has no per-binding representation.
Use `http/openapi.json` for contract-driven testing and exchange; the official emitters' output is not a substitute.
`@@httpSecurity` appears only there, as the operation's `security` and `components.securitySchemes` named after the scheme models: generated clients and providers neither send nor verify credentials, which the host transport and authentication own.
Meanings that the projections cannot express, among them the contract's JSON depth limit, which generic schema validation does not enforce, are listed as `x-contract-limitations` in the JSON projections and under Limitations in `docs/reference.md`.

The generated handler interface is the contract side of the connection.
A hand-written adapter implements it and calls the application, so the application does not depend on generated code.
A generated provider returns invalid input and an unknown operation to the host as typed results, and the host decides the response.
Cancellation is its own terminal outcome in every language and is never a declared rejection, an invalid-input result, or a communication failure.
Rust returns `ProviderFailure::Cancelled` and `OperationFailure::Cancelled`, C# ends the effect as `EffectExit.Canceled` from the cancellation token that `EffectRuntime` owns, and TypeScript rejects the awaited result with the `AbortSignal` reason unchanged so that the caller's Effect runtime owns the terminal state.
An unknown-member diagnostic names the containing object by its JSON pointer in `path` and the member in `key`.

TypeScript `create`, `decode`, `fromWire`, and provider acceptance return `BoundaryRejection` on failure: read `error.violations` for known-member failures and `error.diagnostics` for unknown-member observations.
Unknown values never enter either collection, including when a known member fails.
`encode` and `toWire` retain their violation-array error type.

A generated client ignores the unknown members of a result it accepts, whether a success or a declared rejection, and passes their locations and names, never their values, to a recorder the host supplies.
In TypeScript the recorder is the optional `onUnknownMembers` of `HttpClientOptions` and `IpcClientOptions`, called as `(operation, diagnostics)` only when a payload carried at least one unknown member.
In C# it is the `UnknownMembers` that `IClientRequirements.UnknownMembers` returns: `new UnknownMembers()` passes nothing to the host, and `new UnknownMembers(recorder)` calls `recorder(operation, members)` with an `ImmutableArray<UnknownProperty>`.
The C# client checks for cancellation after the transport returns and before it decodes the response, so a call cancelled by then ends as `EffectExit.Canceled` and records nothing.
An exception the recorder throws is a defect of the call, never a communication failure: C# ends the effect as `EffectExit.Defected`, and TypeScript rejects the awaited result with it.
The Rust client has no recorder.

Existing C# hosts migrate as follows: an `IClientRequirements` implementation adds `public UnknownMembers UnknownMembers { get; } = new();`, or `= new(recorder);` to record the members, and a direct caller of `<Operation>OutcomeCodecs.DecodeIpcEnvelope(json)` passes `DecodeIpcEnvelope(json, _ => { })` to keep ignoring them.

A client that rebuilds a request from a result and drops the members it does not know would erase the sender's newer members when it sends the request back.
`@@writeBack(op, ...sources)` declares that the input of `op` is rebuilt from results of the named read operations, and the client then refuses to send `op` once a result of any source carried unknown members.
The client keeps this record by operation name, not by individual result, for the rest of its life: in TypeScript the client object that `createHttpClient` or `createIpcClient` returned, and in C# the `UnknownMembers` instance the requirements expose, shared by every operation run with them.
A later result without unknown members does not lift the refusal, and the client records the source before calling the recorder, so a recorder that throws does not lift it either.
TypeScript returns the refusal `{ kind: "writeBackRefused", sources }`, a `WriteBackRefusal` naming the sources that received unknown members, as the method's failure without sending anything.
C# returns `<Operation>Failure.Communication` whose `CommunicationFailure.Reason` is `"write-back-refused"`, without sending anything.
A call cancelled before it starts ends as the cancellation, not as the refusal.
Rust keeps no record across calls, so its target reports an operation with `@@writeBack` as `rust-unsupported` at generation.
An operation takes at most one `@@writeBack`, which names at least one source, none twice and not the operation itself; each source is a public operation published over every binding of `op`, so the same client observes it.
The emitter reports any other declaration as `invalid-write-back`.
The OpenAPI projection lists the sources of a write-back as the operation's `x-contract-write-back-sources`, and the reference document names them in the operation's section; only a generated client enforces the refusal, which generic OpenAPI and JSON Schema consumers do not.

TypeScript codecs use synchronous stack-safe traversal, bounded in depth only by the contract's JSON depth limit.
They reuse completed immutable children, reject declared ancestor cycles rather than shared DAG children, and never read unknown local member values.
`encode` writes JSON directly; `toWire` produces an independently owned binding graph.
Hosts remain responsible for output limits before sending; a request body is bounded by `@@httpBodyLimit` where the operation declares one, and by the host otherwise.

The JSON wire profile rejects duplicate object member names everywhere, including equal values, escaped-equivalent names, and unknown subtrees.
Both text and UTF-8 byte entrypoints reject a leading BOM and ill-formed Unicode rather than replacing it.
U+FEFF inside strings and keys, other well-formed characters, and exact numeric spellings are preserved without normalization or a binary64 restriction.
An input that is ambiguous under these rules is rejected, never repaired or normalized.

## Language integration

### TypeScript

The generated code returns `Result` and `AsyncResult` from `ts-results-es` and does not define an effect type.
The module named by `typescript-effect-module` exports `Effect<Env, E, A>`, callable as `(env, signal, deadlineAt) => AsyncResult<A, E>`, and `deferEffect`, which takes a function of that shape.
`createFetchTransport` forwards the signal, forces manual redirect handling, and adds no timer. Browser `opaqueredirect` responses are contract defects, not successful responses or communication failures.
`createFetchTransport` never infers cancellation from an error's type or name alone.
Under an aborted signal, a rejection with its exact reason is cancellation, and so is a platform `AbortError` `DOMException`, which WebKitGTK returns instead of the reason when an abort interrupts a body read; both reject with the signal's reason unchanged.
An `AbortError` while the signal is not aborted is a defect.
Other asynchronous `TypeError` rejections remain communication failures regardless of the signal state, except for a body that was already consumed or locked when reading began.
Synchronous throws, unusable-body failures and other defects remain unchanged.
An injected fetcher must follow native Fetch's failure contract: an asynchronous programming-error `TypeError` from a custom fetcher cannot be distinguished from a network failure.
A host-supplied `RequestBodyReader` follows the same rule for provider requests.

Install the generated module's runtime dependencies directly in the consuming application:

```sh
npm install --save-exact ts-results-es@7.1.0 lossless-json@4.3.3 @streamparser/json@0.0.26 @scure/base@2.4.0
```

Pattern-bearing generated modules require the consuming application's own direct runtime dependency `"re2js": "2.10.0"` in `package.json`.
Do not rely on the generator's transitive installation: generation emits TypeScript source, not a consumer package manifest.
Pattern-free modules import no RE2JS.
The generator also uses RE2JS for pattern preflight and constant validation; `@eslint-community/regexpp` 4.12.3 is a generator-only parser dependency and is not imported by generated code.

A contract declaration named like a support declaration of `contract.ts`, such as `Violation` or `Accepted`, is exported under its own name, and the support declaration is exported with a `$` prefix instead, as `$Violation` and `$Accepted<T>`.
A declaration named like a JavaScript global that the generated code uses, such as `Error`, `Map` or `String`, or ending in `AcceptedInput`, `Success` or `Rejection`, is exported with the `$` prefix itself.

### C#

The generated projects require [TypeModeling `v0.7.2`](https://github.com/YukiIto1999/typemodeling-dotnet/tree/v0.7.2) and [EffectSystem `v0.8.0`](https://github.com/YukiIto1999/effectsystem-dotnet/tree/v0.8.0).
Place the source checkouts side by side as `typemodeling-dotnet/` and `effectsystem-dotnet/`.
Write the absolute project paths once, as the MSBuild properties `TypeModelingProjectPath` and `EffectSystemProjectPath`, in the consuming repository's `Directory.Build.props`.
MSBuild imports the first `Directory.Build.props` that it finds when it walks up from each project's directory, so every project in that tree receives the same settings.
A property set only in the consuming `.csproj` is not forwarded to referenced projects.
The generated projects are ordinary projects of the consumer: they declare no analyzer reference and import no props of their own.
Every C# project below that `Directory.Build.props`, generated or hand-written, receives its analyzers from the props that the file imports, so write the import once in the `Directory.Build.props` at the root of the consuming repository and in no project.
`csharp/Contract.Analysis.props` imports `TypeModeling.Analysis.props` from the TypeModeling checkout that `TypeModelingProjectPath` names, which attaches `TypeModeling.Analyzers` to every C# project without adding analyzer assemblies as runtime dependencies.
It adds only what belongs to the generated contract: `CS8509`, `CS8524`, `CS8655`, `CS8846`, `CS8847` and `TYPMOD021` are errors, and a generated global analyzer configuration enables `TYPMOD021`.
Replace `/absolute/path` with the directory containing the two source checkouts, and `generated` with the generated output directory:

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

A consuming `.csproj` has no import and only references the generated project:

```xml
<ItemGroup>
  <ProjectReference Include="$(GeneratedContractRoot)/csharp/types/Contract.Types.csproj" />
</ItemGroup>
```

`dotnet build` needs no properties.
Because `Directory.Build.props` imports files from the generated output, generate before you build.
When the generated output sits below the directory of `Directory.Build.props`, the generated projects receive the same settings.
A generated project imports nothing itself, so output outside that tree builds only when its dependency paths come from environment variables or `dotnet build -p:` properties, and nothing analyzes it: it receives neither the analyzers nor the error policy.
Without the TypeModeling analyzer the compiler reports `CS8509` for the generated switches over closed types, so that build prints those warnings and fails under `TreatWarningsAsErrors`.
To analyze it, put a `Directory.Build.props` above the generated directory that imports the same two files as the example above, because the generated projects do not receive the consumer's `Directory.Build.props` there.
When `Directory.Build.props` exists at several levels, MSBuild uses only the nearest one; to keep the settings above it, begin the nearer file with `<Import Project="$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))" />`.

A consumer of only the types unit can omit `EffectSystemProjectPath` and the `Contract.EffectAnalysis.props` import.
`csharp/Contract.EffectAnalysis.props` imports `EffectSystem.Analysis.props` from the EffectSystem checkout that `EffectSystemProjectPath` names, which attaches `EffectSystem.Analyzers`, and it makes `CS8603` and `EFFSYS001` to `EFFSYS015` errors, except `EFFSYS004` and `EFFSYS008`, which EffectSystem removed.
An uninitialized `Effect` is `null`, so `CS8603` rejects a consumer that returns `default` instead of an effect.
It also rejects every other possibly null return in the projects that the import reaches, and the compiler reports it only in code with nullable reference types enabled (`<Nullable>enable</Nullable>`) and not for `default!`.
A consumer that uses `Effect` keeps that import after `Contract.Analysis.props`, as in the example.
Both generated files import an owner's props only when nothing imported it before, so a `Directory.Build.props` that already imports `TypeModeling.Analysis.props` or `EffectSystem.Analysis.props` keeps a single attachment of each analyzer.
A missing or stopped analyzer fails the build with the owners' diagnostics (`TYPMOD201` to `TYPMOD203`, `TYPMOD022`, `EFFSYS201`, `EFFSYS202`, `EFFSYS016`), and a checkout without the props at its root fails it with an error that names the project-path property.
To fail a solution build for a project that these imports did not reach, add the `Directory.Solution.targets` that the owners' READMEs describe.
Generated switches over closed types enumerate every variant without a default or discard arm.
The generated global analyzer configuration enables `TYPMOD021`, which rejects explicit catchall arms over closed types. Consumers import this configuration through `Contract.Analysis.props`, so adding a future variant requires an explicit consumer case.
Effect-building methods take no deadline argument. The composition root constructs `EffectRuntime` with the requirements and deadline diagnostics, creates one `Deadline` with `Deadline.FromBudget(timeProvider, budget)`, and passes it with the deadline-failure factory to `Run`; native effects receive that same deadline through `Try` and `Async`. IPC transports accept `Deadline` with the cancellation token last, and HTTP transports read `HttpRequestOptionsKey<Deadline>` through `ContractClient.DeadlineOption`.
A `Deadline` measures the remaining time on the clock of its own process, so an IPC transport to another process sends `deadline.RemainingForRemoteCall()`, and the receiving host creates its own deadline from that duration with `Deadline.FromBudget`.
`IClientRequirements.Http` supplies an `IHttpTransport`, while `ServiceOrigin` supplies the destination. Use the generated `SocketsHttpTransport` for native HTTP: it owns its handler and connection pool, disables redirects after host configuration, and adds neither an `HttpClient` timeout nor response buffering. The host disposes the transport; each response belongs to its caller. A configuration callback must not retain or later mutate the handler. Custom transports implement the same no-redirect contract.
Arrays have nominal immutable wrappers named `<ArrayName>Codec.Value`, backed by `ImmutableArray<T>`; nesting them in their codecs avoids introducing additional top-level contract-name exclusions. Their default struct value is invalid, and their factories copy and validate caller-owned collections. Private work stacks handle object, array, union, and provider-default traversal, bounded in depth only by the contract's JSON depth limit. Defaults preserve shared-child identity, do not merge distinct equal-valued children, and reuse unchanged children. JSON acceptance rejects duplicate names, a leading BOM, and ill-formed Unicode even inside unknown values, while preserving valid character and numeric spellings. A request body is bounded by `@@httpBodyLimit` where the operation declares one and JSON nesting by the contract's JSON depth limit; other input-size limits and output-size limits remain the host's responsibility.
The support types `Accepted<T>`, `Violation`, `UnknownProperty`, `ContractFailure`, `Presence<T>`, `ExactDecimal` and `CommunicationFailure` live in the namespace `<Namespace>.Runtime`, next to `<Namespace>.Provider` and `<Namespace>.Client`; import it with `using <Namespace>.Runtime;`.
The generated projects disable `ImplicitUsings` and qualify every framework and support name, so a contract declaration may take any name except `Runtime`, `Provider` and `Client`.
A union case named `Value`, `Create`, `Equals` or like another member of its record, or like its union, is reported at the variant; give it another name with `@friendlyName`.
Object and provider-accepted models are sealed get-only classes with reference equality, not records with recursive equality or `with` cloning. Array values compare their immutable backing-storage identity. Union and outcome records retain exhaustive cases, but their composite payload observations do not recursively traverse object graphs. These observations are not wire-equivalence checks; use generated construction and codecs rather than depending on deep record equality.

### Rust

The generated crates use the standard `Result` and futures, with `CancellationToken` from `tokio-util` for cancellation.
The host owns the server: it passes each request to `dispatch_http` or `dispatch_ipc` and maps the returned `ProviderFailure` to its own response.
For native HTTP, construct `ReqwestTransport` with `ReqwestTransport::new(reqwest::Client::builder(), origin)?`. It applies the no-redirect policy to the host-configured builder before building the client, so it accepts no already built `reqwest::Client`.
IPC hosts pass the original UTF-8 JSON `String` directly to `dispatch_ipc` and return its generated envelope text; `IpcTransport` uses the same text boundary. Tauri commands receive that string instead of a generic JSON DOM, so framework parsing cannot impose an earlier nesting limit or normalize exact numbers.
Construction, decoding, encoding, defaults, equality, debugging, cloning, and destruction of recursive values do not recurse with value depth. Immutable composite payloads are shared; borrowed access and cloning do not copy descendant graphs. Native string and UTF-8 byte decoding enforce the strict JSON profile above, including duplicate names in unknown subtrees.
The generated Rust README supplies a declaration-graph-derived `recursion_limit` for each consumer crate root. This compiler allowance is separate from runtime JSON depth, is not inherited through dependencies, and must also be applied to independent binary and integration-test roots that own the generated types.
The types crate keeps its codec vocabulary, `Accepted`, `Binding`, `Diagnostic`, `ExactNumber`, `ValidationFailure` and `Violation`, in its `runtime` module and re-exports it at the crate root with `pub use runtime::*`.
A contract declaration of the same name takes precedence over that glob re-export, so `<prefix>_types::Violation` is the contract's declaration and `<prefix>_types::runtime::Violation` the codec's.
Generated code names the standard library through `::std` paths, so a contract declaration may take any name except `runtime`, `Self`, `Some`, `None`, `Ok` and `Err`.
The provider and client crates re-export the transport crate as before; a contract declaration named like a transport type, such as `Instant` or `CommunicationFailure`, is reached through `<prefix>_types`.
The manifests carry the lints of the architecture standard and require Rust 1.94.0 or a newer compatible compiler.
The supported floor follows the pinned native acceptance toolchain, not the edition floor, which does not establish compiler support.
The minimum-version proof is the existing native Rust collection run once with `RUST_CONTRACT_EXACT_MINIMUM=1`, which fails unless rustc and Cargo are exactly 1.94.0.
That collection builds every generated dependency unit for the three fixed contracts and executes the public construction and codec observations.
Without that switch, native builds allow newer compatible compilers.

## Limits

The emitter reports each of these at the declaration and generates nothing.

| Limit                                                                                              | Affected                                                         |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `unixTimestamp` encoding                                                                           | C#, Rust                                                         |
| `@pattern` outside the safe common profile below                                                   | All, including Rust-only generation                              |
| `@pattern` within that profile                                                                     | Rust also requires an equivalent in `regex`                      |
| `@pattern` within that profile whose estimated .NET non-backtracking automaton exceeds 10000 nodes | C#                                                               |
| `@preserveLexical` on a boolean or bytes scalar                                                    | Rust                                                             |
| An HTTP method outside the nine standard methods                                                   | Rust                                                             |
| `@@writeBack` on an operation                                                                      | Rust                                                             |
| A nullable parameter placed in the path, the query, or a header                                    | All                                                              |
| A nullable raw binary body                                                                         | All                                                              |
| Two distinct numbers beyond the binary64 range referenced through a `const` or an alias            | All, because TypeSpec 1.17 does not expose their source spelling |

A top-level bytes request body is sent as raw bytes.
To send bytes as JSON, put a bytes field inside an object body, such as `model Upload { data: bytes; }`; the body is JSON and the field uses its declared wire encoding.

`@@httpMultipart(op)` sends the remaining parameters of a `"*"` body as multipart/form-data, one part per parameter named by its wire name.
A `@filePart` model is a file part, with `contentType` as the part's Content-Type, `filename` as its Content-Disposition filename, and `contents` as its bytes; a part without a Content-Type is `text/plain`.
An array of `@filePart` models is one part per element under the same name, so zero files are the empty array.
A scalar, literal, or enum parameter is a `text/plain` part spelled like a query value, and any other parameter is an `application/json` part.
The provider ignores a part that no parameter names, and rejects a duplicated single part or a malformed form at the form's position.
`@@httpMultipart(op, #{ pages: 20000000, note: 64000 })` limits the body of each named part to that many bytes; for a repeated part the limit applies to each element, and `@maxItems` on the array limits their number.
The generated provider in every language rejects a larger part as invalid input with the rule `maxBytes` at the part's position, such as `/note` or `/pages/1`, before the handler runs.
The whole form is still read and written in memory like every other request body, within the request body limit below.
The OpenAPI projection describes a file part as binary; when its `contentType` is a string literal or an enum of strings, the part's `encoding.contentType` lists those media types in declaration order, so a contract-driven tool sends only accepted media types.
The IPC binding of the same operation carries the parameters as JSON, with a file part's `contents` in base64.
A multipart operation is reported when its body selector is not `"*"`, when it declares `@@httpMultipart` twice, when a part name contains a quote, backslash, or control character, when a text or file part is nullable, when a repeated file part is optional or nullable, and when a `@filePart` model has another shape.
A part limit is reported when it names no part (`unknown-part-limit`) or is not a positive integer (`invalid-part-limit`).

`@@httpBodyLimit(op, 4194304)` limits an operation's request body to that many bytes, and `@@httpBodyLimit(Namespace, 4194304)` limits every operation of the namespace and its nested namespaces that declares none nearer.
The generated provider in every language rejects a longer body as invalid input with the rule `maxBytes` at the root before the handler runs.
The C# and Rust providers stop reading once the body passes the limit.
The TypeScript provider first rejects a request whose declared `Content-Length` passes the limit, before checking the media type and without reading the body, even for an operation whose optional body parameter may be absent.
It then passes the limit to the host-supplied `RequestBodyReader` and rejects a returned body longer than the limit.
The reader must stop reading once more bytes than the limit have arrived and return the bytes it read, which are then longer than the limit; a reader that truncates to exactly the limit makes the provider accept the truncated body.
The C# provider also exposes the limit as `<Operation>HttpRequestCodec.MaxBodyBytes` so a host can bound its transport with the same value.
When every HTTP operation of the contract declares a limit, the C# types assembly also emits `<Namespace>.Runtime.HttpRequestLimits.MaxBodyBytes`, the largest of them, for a host that relays requests before routing them; it is absent when any HTTP operation declares no limit.
The OpenAPI projection carries the limit as `x-contract-max-body-bytes` on the request body.
A body limit is reported when one target declares it twice (`duplicate-body-limit`), when it is not a positive integer (`invalid-body-limit`), and when a part limit exceeds it (`part-limit-exceeds-body-limit`); every declaration is checked, including one that no operation inherits because each declares its own.
A limit placed on an operation without an `http` publication is reported as `unpublished-binding`; such an operation may sit in a namespace that declares one.

`@@jsonDepthLimit(Namespace, 64)` limits the nesting of JSON arrays and objects, the outermost one counting as 1, in every document the contract decodes, including unknown members and JSON form parts.
The selected namespace or its nearest declaring ancestor supplies the limit.
Decoding a deeper document stops before it is read into values and rejects it with the rule `maxDepth` at the root; brackets inside strings do not count.
The text of each JSON form part and of each received path, query or header parameter is measured on its own, and a deeper one is also rejected at the root rather than at its name.
An IPC result envelope may nest one level deeper than the limit, since its payload sits below its root; a client that receives a deeper result reports a defect that names `maxDepth` at the root.
Without the declaration, the limit is 64, or the deepest nesting that a value of the contract's types reaches when that is deeper, an array whose `@maxItems` is 0 counting as one level without its element; the headroom above the types admits unknown members that a later sender nests deeper.
64 is the default `MaxDepth` of System.Text.Json, so a contract without the declaration accepts the nesting that a default .NET JSON reader accepts.
A contract with a recursive type reaches no deepest nesting and must declare the limit.
Because unknown members count, a contract whose later versions may nest deeper than this limit should declare a limit that leaves room for them.
A depth limit is reported when a namespace declares it twice (`duplicate-depth-limit`), when it is not a positive integer (`invalid-depth-limit`), when it is below the nesting of the contract's non-recursive types or of the smallest value of a recursive type, such as 2 for `model Tree { children: Tree[]; }` (`insufficient-depth-limit`), and when a contract with a recursive type declares none (`missing-depth-limit`).

An outcome whose whole payload is `ContractGenerator.StreamedFile` is a binary file streamed as the response body instead of being held in memory:

```typespec
@outcomes union Downloaded { file: StreamedFile, missing: void }
op download(id: string): Downloaded;
@@publish(download, #["http"]);
@@httpBinding(download, "GET", "/records/{id}/download");
@@httpParameter(download, "id", "path", "id");
@@httpResult(download, "file", 200, "application/*");
@@httpResult(download, "missing", 204);
```

The handler returns the file's Content-Type, an optional filename and its contents as a stream: `{ contentType, filename?, contents: ReadableStream<Uint8Array> }` in TypeScript and `StreamedFile(ContentType, FileName, Contents)` with a `Stream` in C#.
The provider sends the contents as they are read, with Content-Disposition `attachment` carrying the filename as `filename*` in UTF-8, preceded by a quoted `filename` when the name is printable ASCII without a quote or backslash.
The client returns the file as soon as the headers arrive, without reading the body; the caller reads `contents` once, and the filename is recovered from `filename*` before `filename`.
The result's media type may be a range such as `image/*` or `*/*`, and a Content-Type outside it is a contract defect on both sides.
`StreamedFile` is reported elsewhere than as the whole payload of an outcome (`misplaced-streamed-file`), on an operation with an IPC binding (`unsupported-ipc-file`), with a Content-Type or Content-Disposition selector (`file-header-selector`), and by the Rust target, which has no stream representation for it; a media range on a non-file result is reported as `media-range-result`.

A nested number beyond the binary64 range inside `@providerDefault`, as in `#{n: 9007199254740993}`, stops the TypeSpec 1.17 compiler before the emitter runs.

### Safe pattern profile

`@pattern` is an optional capability with a closed subset of ECMAScript Unicode (`u`) semantics and no other flags.
This restriction applies to the common authoring profile, not only to the TypeScript backend: a pattern that Rust could execute can still be rejected before Rust-only generation.
Rust and C# retain their additional target-specific restrictions.

The profile admits Unicode scalar literals and escapes (including correctly paired surrogate escapes), concatenation, alternation including empty alternatives, ordinary/noncapturing/named groups, and greedy or lazy `?`, `*`, `+`, and counted quantifiers within the engine's compilation limits.
Capture names and captures are erased because validation exposes only a boolean result.
It also admits strict non-multiline `^` and `$`, dot, character classes and ranges, class unions and complements (including empty and negated-empty classes), and `\d`, `\D`, `\w`, `\W`, `\s`, `\S`.
Dot excludes exactly LF, CR, U+2028, and U+2029; digits are ASCII `0–9`, and word characters are ASCII letters, digits, and underscore.
Whitespace is exactly U+0009–000D, U+0020, U+00A0, U+1680, U+2000–200A, U+2028–2029, U+202F, U+205F, U+3000, and U+FEFF; uppercase escapes complement the corresponding sets.
There is no Unicode normalization or implicit full-string matching: source `a` matches `"ba"`, while `^a$` does not match `"a\n"`.

Backreferences, all lookarounds, word-boundary assertions (`\b`, `\B` outside classes), Unicode property escapes, inline flag modifiers, isolated-surrogate literals, and any other unsupported syntax are rejected.
Engine compilation limits also reject otherwise legal expressions such as `a{1001}` and `(a{40}){40}`; they are not input-length limits.
Invalid syntax produces `invalid-pattern`; legal but unsupported patterns produce source-positioned `unsupported-pattern` issues.
These blocking issues prevent publication of every selected output, before default normalization, default validation, or finite-domain evaluation.
Direct TypeScript rendering also rejects ineligible patterns with `typescript-pattern`.

Generated TypeScript uses synchronous RE2JS matching against the original string, compiling each distinct pattern source once per generated module and calling `.test`, not the full-match `.matches` API.
Generator-owned default and literal/enum domain checks use the same safe executor; none of these paths executes authored patterns through native `RegExp` or falls back to it.
For a fixed admitted pattern, this removes catastrophic backtracking, but does **not** bound total work across arbitrarily large input, many fields, or many patterns.
Request size limits other than the request body limit of `@@httpBodyLimit` and the JSON depth limit, scheduling, and resource budgets remain host responsibilities.
This guarantee starts at the generator-owned profile/execution boundary.
Before the emitter's preflight, TypeSpec 1.19.0's `@pattern` decorator constructs native `RegExp(pattern)` to check syntax and stores the original source; that decorator does not perform matching.
Replacing generator-owned matching therefore does not remove frontend native regex parsing or establish an end-to-end resource bound for arbitrary hostile compiler input.

Generated C# matches the original string with a `RegexOptions.NonBacktracking` `Regex`, built once per distinct pattern source in a static field of `Wire`.
Matching is a partial `IsMatch`, and `^` and `$` translate to `\A` and `\z`, so `^a$` does not match `"a\n"`.
Direct C# rendering also rejects a pattern that fails the common profile, as `unsupported-csharp`.
.NET reads UTF-16 code units, so the generator translates the pattern again from the shared syntax tree: literals and character sets become expressions in which supplementary planes are surrogate-pair alternatives.
A pair is never split into two matches, and dot and complements read one code point at a time.
A string with an unpaired surrogate is rejected as a `format` violation by the code-point check that runs before the pattern, so no expression reads an unpaired surrogate.
Lazy markers do not change a boolean result and are dropped.
A group with an empty alternative is written as an optional group of the other alternatives, because .NET's tree reduction otherwise drops the lower bound of `(?:a+|)+` and rejects empty input.
Authored patterns are never run by a backtracking engine, and there is no fallback to one.
For a fixed admitted pattern, this removes catastrophic backtracking, but does **not** bound total work across arbitrarily large input, many fields, or many patterns.

Before it builds a non-backtracking matcher, .NET estimates the size of its automaton and throws `NotSupportedException` above its default limit of 10000 nodes.
The generator computes an upper bound of the same estimate and rejects a larger expression at its declaration as `unsupported-csharp`, for C# generation only.
The estimate is the number of literals and character sets after counted repetitions are written out, plus one, multiplied by five when the expression contains `^` or `$`.
A BMP literal and a character set without supplementary planes count as 1, and a supplementary literal counts as 2.
A character set that includes supplementary planes counts 1 for its BMP part, if any, and 2 for each surrogate-pair alternative, so dot counts as 3.
`?` and `*` count their body once, `+` twice, `{n}` and `{m,n}` n times, and `{m,}` m + 1 times.
Therefore `^.{666}$` and `^[a-z]{1000}$` are accepted, while `^.{667}$` and `^(?:ab){1000}$` are rejected.
.NET can shrink the estimate by merging alternatives, so some rejected expressions could still be built by .NET itself.
A host that lowers the AppContext value `REGEX_NONBACKTRACKING_MAX_AUTOMATA_SIZE` below 10000 can make the construction of an accepted expression fail, so it must not.

After checking a value's kind, applicable codepoint-length and UUID checks may suppress the pattern check for that same value.
Their violations remain, and siblings and independent fields continue to be checked; not every failing rule on one value is promised a separate violation.
An executed pattern mismatch remains a `format` violation.
Pattern validation uses the common result algebra: success carries the accepted value and unknown-member diagnostics; failure retains violations and already collected diagnostics without a partially accepted value.

The internal model and JSON Schema/OpenAPI projections retain the original ECMAScript source, not the translated RE2JS expression.
External schema validators own their execution safety; the generated runtime's guarantee does not transfer to them.
Verify browser and Tauri compatibility in the target environment with the generated consumer and its required dependencies installed.

The IPC binding is a request and a response over a transport that the host supplies.
Its fixtures include generic separate-process transports and a [real Tauri/Wry webview](./tests/fixtures/tauri/README.md) with generated TypeScript consumers and Rust provider dispatch.
That desktop fixture targets Linux with GTK3 and WebKitGTK 4.1; it is not a claim of acceptance on Windows, macOS, or mobile.

## Verification

From the repository root, `npm run verify:push` is the acceptance entry: run it once in the prepared development environment on what you merge into `develop`. Its success decides acceptance; there is no pre-push hook or CI that runs it again.
Acceptance judges the commit to send, HEAD, and never the working tree's uncommitted changes: the entry checks HEAD out into a dedicated clone under `.devenv/state/accept/` and runs there, so editing may continue during the run.
For a release, `npm run verify:summary` runs the same task graph on the release commit and then writes the tag summary, so it is that commit's acceptance; do not run `verify:push` on it first.
`verify:push` checks build, types, format and lint, known vulnerabilities in the lock files, module boundaries, Small tests, local compiler and publication acceptance, and the generated TypeScript, C#, minimum-version Rust, and WebView acceptance.
While working, run the checks that the change touches; `npm run verify` runs every acceptance task except the per-language acceptance.
The checks are tasks of an Nx task graph. The acceptance clone keeps its own content cache, so an acceptance reruns only what changed since the previous one there; C#, Rust, and WebView acceptance run every time because their inputs extend beyond the workspace. Native build tools own incremental compilation, and missing required tools fail instead of skipping tests.
Native C# preparation audits the dependency package graph online and records its package hashes for isolated acceptance; the acceptance clone prepares and audits again when the preparation inputs change, and `npm run verify:summary` refreshes this point-in-time audit before release verification.
`npm run audit:registry` checks online, independently of any change, that every version a consumer resolves is still offered: the exact crate pins of the generated `Cargo.toml` files, the npm runtime packages of the generated TypeScript at the versions above, and the NuGet closure of the C# source dependencies recorded by the last audit. A yanked, deprecated, unpublished, unlisted or missing version fails it, and so does a registry that cannot be reached. Acceptance does not include it; the maintainer's workstation runs it daily, and `npm run verify:summary` runs it before release verification.
`npm test` rebuilds and runs every test collection through its size runner without reusing cached results; use it when a cache key is suspected to miss an input, not as acceptance.
There is no separate `verify:full` alias for the same suite.
[CONTRIBUTING](./CONTRIBUTING.md#検証) describes preparation, test sizes and their sandboxed runners, the task graph and the inputs of its cache, and resource limits.

## Contributing and security

Development conventions are in [CONTRIBUTING.md](./CONTRIBUTING.md) (Japanese), and released changes in [CHANGELOG.md](./CHANGELOG.md).
Report vulnerabilities as described in [SECURITY.md](./SECURITY.md), not in public issues.

## Architecture standard

The architecture standard is [architecture-standard](https://github.com/YukiIto1999/architecture-standard) (Japanese).
Conformance is always judged against the current text of the standard.
Application follows the section 適用のしかた (how to apply) in the standard's README.
The current contracts and reader-facing documents start at this README.

### System properties

The values use the vocabulary of the standard's README.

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

Contract Generator is an emitter that the TypeSpec compiler `tsp` loads into its own process for one compile, and it is distributed as release tags of this public repository.
The UI is the terminal, where `tsp` prints the emitter's diagnostics.
The state it works on is the consumer's contract source. The generated files can be recreated by another compile, and one run at a time owns an output directory.
Having no service and no customers to separate, it has no value for 計画停止 and テナント.

## License

MIT
