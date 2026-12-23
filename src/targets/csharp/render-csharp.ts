import { Err, Ok, type Result } from "ts-results-es";
import type {
  ContractModel,
  EmissionOptions,
  GeneratedFile,
  GenerationIssue,
} from "../../model/contract-model.js";
import { renderAcceptance } from "./acceptance.js";
import { renderClient } from "./client-unit.js";
import { wireConstant } from "./constants.js";
import { CSharpContext } from "./context.js";
import { doc } from "./docs.js";
import { collectIssues } from "./issues.js";
import { lines, name, quote } from "./naming.js";
import { communicationFailure, renderOperationTypes, streamedFile } from "./outcomes.js";
import { renderPatterns } from "./patterns.js";
import { analysisConfig, analysisProps, effectAnalysisProps, project } from "./project-files.js";
import { acceptanceNodes } from "./provider-default-plan.js";
import { renderProviderDefaults } from "./provider-defaults.js";
import { renderProvider } from "./provider-unit.js";
import { renderType } from "./render-type.js";
import { runtime } from "./runtime.js";
import { runtimeAlias, runtimeNamespace } from "./reserved-names.js";
import { readUse } from "./use-codec.js";

/** Namespaces that the runtime namespace imports for its fixed support source */
const runtimeUsings = [
  "System",
  "System.Collections.Generic",
  "System.Collections.Immutable",
  "System.Globalization",
  "System.IO",
  "System.Linq",
  "System.Numerics",
  "System.Text",
  "System.Text.Json",
  "System.Text.RegularExpressions",
  "TypeModeling.Domain",
];

/** Classes whose extension members generated code calls; a static import brings no type name into scope */
const extensionClasses = [
  "System.Linq.Enumerable",
  "System.MemoryExtensions",
  "System.Collections.Immutable.ImmutableArray",
  "System.Collections.Generic.CollectionExtensions",
  "TypeModeling.Domain.ResultAccumulation",
  "TypeModeling.Domain.ResultFailureHandling",
  "TypeModeling.Domain.ResultMapping",
  "TypeModeling.Domain.ResultSequencing",
];

/** Effect extension classes that the provider and client units call */
const effectExtensionClasses = [
  "EffectSystem.Domain.EffectFailureHandling",
  "EffectSystem.Domain.EffectMapping",
  "EffectSystem.Domain.EffectProvision",
  "EffectSystem.Domain.EffectSequencing",
];

/** Header of one generated source file
 *
 * Generated code names every type through `global::` or the `ContractRuntime::` alias, so a contract declaration of any name hides nothing it uses.
 * Only extension members come from static imports, which bring no type name into scope.
 * @param namespace - Escaped root namespace
 * @param extensions - Classes whose extension members the file calls
 * @returns Nullable context, runtime alias and static imports
 */
function header(namespace: string, extensions: readonly string[]): string {
  return lines(
    "#nullable enable",
    `using ${runtimeAlias} = global::${namespace}.${runtimeNamespace};`,
    ...extensions.map((owner) => `using static global::${owner};`),
  );
}

/** Values of the `@constant` models, completed by the readers of the models they extend
 * @param c - Target context
 * @returns Static class, or nothing when the contract declares no constant
 */
function renderConstants(c: CSharpContext): string {
  const constants = c.model.constants ?? [];
  if (constants.length === 0) return "";
  return lines(
    doc("Values of the contract's @constant models"),
    "public static class ContractConstants {",
    ...constants.map((constant) => {
      const t = c.use(constant.type);
      const json = quote(wireConstant(c, constant.type, constant.value));
      return lines(
        doc(constant.description || `Contract constant of ${c.node(constant.type.id).name}`),
        `public static readonly ${t} ${name(constant.name)} = ${runtimeAlias}::Wire.Constant<${t}>(${json}, (element, c, path, binding, encoding) => ${readUse(c, constant.type, "element", "path")});`,
      );
    }),
    "}",
  );
}

/** Ceiling a host relaying every HTTP operation applies before routing, present only when every HTTP operation declares a body limit
 * @param c - Target context
 * @returns Static class, or nothing when the contract has no HTTP operation or some HTTP operation accepts an unbounded body
 */
function renderHttpRequestLimits(c: CSharpContext): string {
  const limits = c.model.operations.flatMap((operation) =>
    operation.http ? [operation.http.maxBodyBytes] : [],
  );
  const bounded = limits.filter((limit) => limit !== undefined);
  if (bounded.length === 0 || bounded.length !== limits.length) return "";
  return lines(
    doc("Request body limits of the contract's HTTP operations"),
    "public static class HttpRequestLimits {",
    doc(
      "Largest request body any HTTP operation accepts in bytes, for a host that relays requests before routing them; each operation's own limit is its request codec's MaxBodyBytes",
    ),
    `public const long MaxBodyBytes = ${Math.max(...bounded)};`,
    "}",
  );
}

/** JSON nesting limit that every parse of untrusted text applies
 * @param c - Target context
 * @returns Wire part declaring the contract's limit
 */
function renderJsonDepthLimit(c: CSharpContext): string {
  return lines(
    "internal static partial class Wire {",
    doc("Deepest JSON nesting of arrays and objects that parsing accepts"),
    `internal const int JsonDepthLimit = ${c.model.maxJsonDepth};`,
    doc(
      "Deepest accepted nesting of a document whose root holds separately bounded values one level down: an IPC result envelope or the object of a multipart form's parts",
    ),
    `internal const int NestedDepthLimit = ${Math.min(c.model.maxJsonDepth + 1, 2147483647)};`,
    "}",
  );
}

/** Runtime unit: fixed support, pattern matchers, provider defaults and the communication failure
 *
 * The runtime has a namespace of its own, so a contract declaration may take any of its names.
 * Its imports sit inside that namespace and are found before the contract declarations of the enclosing namespace.
 * @param c - Target context
 * @param namespace - Escaped root namespace
 * @returns Source of the runtime part of the types assembly
 */
function runtimeSource(c: CSharpContext, namespace: string): string {
  return lines(
    header(namespace, []),
    `namespace ${namespace}.${runtimeNamespace};`,
    ...runtimeUsings.map((imported) => `using global::${imported};`),
    runtime,
    renderJsonDepthLimit(c),
    renderPatterns(c),
    renderProviderDefaults(c, acceptanceNodes(c)),
    communicationFailure,
    renderHttpRequestLimits(c),
    c.model.operations.some((operation) => operation.outcomes.some((outcome) => outcome.file)) &&
      streamedFile,
  );
}

/** Pure types unit with every declaration and provider acceptance
 * @param c - Target context
 * @param namespace - Escaped root namespace
 * @returns Source of the contract declarations of the types assembly
 */
function typesSource(c: CSharpContext, namespace: string): string {
  const needs = acceptanceNodes(c);
  return lines(
    header(namespace, extensionClasses),
    `namespace ${namespace};`,
    ...c.model.types.map((node) => renderType(c, node, needs)),
    renderAcceptance(c, needs),
    renderOperationTypes(c),
    renderConstants(c),
  );
}

/** Dependent unit source that imports the types assembly
 * @param namespace - Escaped root namespace
 * @param unit - Unit namespace suffix
 * @param body - Unit declarations
 * @returns Source of one dependent assembly
 */
function unitSource(namespace: string, unit: "Provider" | "Client", body: string): string {
  return lines(
    header(namespace, [...extensionClasses, ...effectExtensionClasses]),
    `namespace ${namespace}.${unit};`,
    body,
  );
}

/** Complete deterministic C# contract emission
 * @param model - Compiler-independent normalized contract
 * @param options - Caller-owned output integration
 * @returns All C# units or source-addressed generation issues
 */
export function renderCSharp(
  model: ContractModel,
  options: EmissionOptions,
): Result<readonly GeneratedFile[], readonly GenerationIssue[]> {
  const c = new CSharpContext(model, options.csharpNamespace);
  const issues = collectIssues(c);
  if (issues.length > 0) return Err(issues);
  const namespace = options.csharpNamespace.split(".").map(name).join(".");
  return Ok([
    { path: "csharp/Contract.Analysis.props", content: analysisProps() },
    { path: "csharp/Contract.Analysis.globalconfig", content: analysisConfig() },
    { path: "csharp/Contract.EffectAnalysis.props", content: effectAnalysisProps() },
    { path: "csharp/types/Contract.Types.csproj", content: project("Types") },
    { path: "csharp/types/ContractRuntime.cs", content: runtimeSource(c, namespace) + "\n" },
    { path: "csharp/types/ContractTypes.cs", content: typesSource(c, namespace) + "\n" },
    { path: "csharp/provider/Contract.Provider.csproj", content: project("Provider") },
    {
      path: "csharp/provider/ContractProvider.cs",
      content: unitSource(namespace, "Provider", renderProvider(c)) + "\n",
    },
    { path: "csharp/client/Contract.Client.csproj", content: project("Client") },
    {
      path: "csharp/client/ContractClient.cs",
      content: unitSource(namespace, "Client", renderClient(c)) + "\n",
    },
  ]);
}
