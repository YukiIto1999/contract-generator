import { Err, Ok, type Result } from "ts-results-es";
import type {
  ContractModel,
  EmissionOptions,
  GeneratedFile,
  GenerationIssue,
} from "../../model/contract-model.js";
import { renderClient } from "./render-client.js";
import { renderContract } from "./render-contract.js";
import { renderProvider } from "./render-provider.js";
import { swapAliases } from "./alias-swap.js";
import { publicTypeName, supportCollisions } from "./target-names.js";
import { validateModel } from "./validate-model.js";

/**
 * Deterministic TypeScript contract publication without filesystem effects
 * @param model - Resolved private contract vocabulary
 * @param options - Caller-owned language integration
 * @returns Complete target files or source-addressed generation failures
 */
export function renderTypeScript(
  model: ContractModel,
  options: EmissionOptions,
): Result<readonly GeneratedFile[], readonly GenerationIssue[]> {
  const issues = validateModel(model, options);
  if (issues.length > 0) return Err(issues);
  const target: ContractModel = {
    ...model,
    types: model.types.map((type) => ({ ...type, name: publicTypeName(type.name) })),
    ...(model.generics === undefined
      ? {}
      : {
          generics: model.generics.map((shape) => ({
            ...shape,
            name: publicTypeName(shape.name),
          })),
        }),
    ...(model.constants === undefined
      ? {}
      : {
          constants: model.constants.map((constant) => ({
            ...constant,
            name: publicTypeName(constant.name),
          })),
        }),
  };
  const effectModule = options.typescriptEffectModule ?? "";
  const collisions = supportCollisions(
    [...model.types, ...(model.generics ?? [])].map((declaration) => declaration.name),
  );
  return Ok([
    {
      path: "typescript/contract.ts",
      content: swapAliases(renderContract(target), collisions, undefined),
    },
    {
      path: "typescript/provider.ts",
      content: swapAliases(renderProvider(target, effectModule), collisions, "C"),
    },
    {
      path: "typescript/client.ts",
      content: swapAliases(renderClient(target, effectModule), collisions, "C"),
    },
  ]);
}
