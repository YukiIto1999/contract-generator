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
import { renderOperationTypes } from "./outcomes.js";
import { renderPatterns } from "./patterns.js";
import { analysisConfig, analysisProps, effectAnalysisProps, project } from "./project-files.js";
import { acceptanceNodes } from "./provider-default-plan.js";
import { renderProviderDefaults } from "./provider-defaults.js";
import { renderProvider } from "./provider-unit.js";
import { renderType } from "./render-type.js";
import { runtime } from "./runtime.js";
import { readUse } from "./use-codec.js";

/** Namespaces that every generated source file imports */
const baseUsings = [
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

/** Header of one generated source file
 * @param extraUsings - Namespaces beyond the shared ones
 * @returns Nullable context and using directives
 */
function header(extraUsings: readonly string[] = []): string {
  return lines(
    "#nullable enable",
    ...[...baseUsings, ...extraUsings].map((namespace) => `using ${namespace};`),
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
        `public static readonly ${t} ${name(constant.name)} = Wire.Constant<${t}>(${json}, (element, c, path, binding, encoding) => ${readUse(c, constant.type, "element", "path")});`,
      );
    }),
    "}",
  );
}

/** Pure types unit with the runtime, every declaration and provider acceptance
 * @param c - Target context
 * @param namespace - Escaped root namespace
 * @returns Source of the types assembly
 */
function typesSource(c: CSharpContext, namespace: string): string {
  const needs = acceptanceNodes(c);
  return lines(
    header(),
    `namespace ${namespace};`,
    runtime,
    renderPatterns(c),
    ...c.model.types.map((node) => renderType(c, node, needs)),
    renderProviderDefaults(c, needs),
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
    header([
      "System.Net.Http",
      "System.Threading",
      "System.Threading.Tasks",
      "EffectSystem.Domain",
      namespace,
    ]),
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
