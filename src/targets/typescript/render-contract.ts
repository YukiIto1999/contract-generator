import type { ContractConstant } from "../../model/constant-model.js";
import type { ContractModel } from "../../model/contract-model.js";
import { constantSource } from "./contract-composites.js";
import { createContext, type ContractContext } from "./contract-context.js";
import { operationSource } from "./contract-operations.js";
import { genericSource } from "./contract-declarations.js";
import { typeSource } from "./contract-types.js";
import { useReaderSource } from "./contract-uses.js";
import { runtimeSource } from "./runtime-source.js";
import { docText, tsdoc } from "./source-text.js";

/**
 * Exported value of a `@constant` model, completed by the reader of the model it extends
 * @param context - Generation state
 * @param constant - Normalized constant
 * @returns Exported immutable constant statement
 */
function constantStatement(context: ContractContext, constant: ContractConstant): string {
  const type = context.byId.get(constant.type.id)!;
  return [
    tsdoc(docText(constant.description, `Contract constant of ${type.name}`)),
    `export const ${constant.name}: ${type.name} = constantOf(${context.readers.get(type.id)!}, ${constantSource(constant.value)});`,
  ].join("\n");
}

/**
 * Specialized immutable declaration and operation value emission
 * @param model - Resolved contract with target-safe declaration names
 * @returns Pure types and codec module
 */
export function renderContract(model: ContractModel): string {
  const context = createContext(model);
  const types = context.types.map((type) => typeSource(context, type));
  const operations = context.operations.map((operation) => operationSource(context, operation));
  const uses = context.uses.map((entry) => useReaderSource(context, entry));
  return [
    ...(context.patterns.size === 0
      ? []
      : [`import { RE2JS as ${context.patternEngine} } from "re2js";`]),
    runtimeSource(model.maxJsonDepth),
    context.constants.join("\n\n"),
    types.map((type) => type.declaration).join("\n\n"),
    ...(model.generics ?? []).map((shape) => genericSource(context, shape)),
    types.map((type) => type.reader).join("\n\n"),
    uses.join("\n\n"),
    types.map((type) => type.writer).join("\n\n"),
    types.map((type) => type.entrypoint).join("\n\n"),
    (model.constants ?? []).map((constant) => constantStatement(context, constant)).join("\n\n"),
    operations.join("\n\n"),
    "",
  ].join("\n\n");
}
