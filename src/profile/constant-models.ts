import {
  getTypeName,
  isTemplateDeclaration,
  type DiagnosticTarget,
  type Model,
  type Type,
} from "@typespec/compiler";
import { SyntaxKind, type Node } from "@typespec/compiler/ast";
import type { ContractConstant } from "../model/constant-model.js";
import type { Constant } from "../model/contract-model.js";
import { compareText } from "../model/ordering.js";
import { inspectType } from "./annotations.js";
import type { CompileState } from "./compile-state.js";
import { normalizeDefault } from "./default-normalization.js";
import { validateDefaultExpansion } from "./default-expansion.js";
import { validateDefault } from "./default-validation.js";
import type { IssueSink } from "./issue-sink.js";
import { literalOf } from "./literals.js";
import { declareNode, publicName } from "./portable-names.js";

/**
 * Value of one property type of a `@constant` model
 * @param state - Normalization state supplying exact numeric spelling and failures
 * @param type - Resolved property type
 * @param expression - Source expression retaining exact numeric syntax when available
 * @param target - Property owning the value for diagnostics
 * @returns Constant, or undefined after reporting a type that admits more than one value
 */
function valueOf(
  state: CompileState,
  type: Type,
  expression: Node | undefined,
  target: DiagnosticTarget,
): Constant | undefined {
  if (type.kind === "Tuple") {
    const items: Constant[] = [];
    for (const [index, item] of type.values.entries()) {
      const source =
        expression?.kind === SyntaxKind.TupleExpression ? expression.values[index] : undefined;
      const value = valueOf(state, item, source, target);
      if (value === undefined) return undefined;
      items.push(value);
    }
    return { kind: "array", items };
  }
  const literal = literalOf(state, type, expression);
  if (literal === undefined)
    state.issue(
      "invalid-constant",
      target,
      `A @constant property is a literal, an enum member or a tuple of them, not ${getTypeName(type)}`,
    );
  return literal;
}

/**
 * Pending value of a `@constant` model, typed by the model it extends
 * @param state - Normalization state receiving the value or its failures
 * @param model - Model marked `@constant` in the selected namespace
 */
export function visitConstant(state: CompileState, model: Model): void {
  inspectType(state, model);
  const base = model.baseModel;
  if (base === undefined || isTemplateDeclaration(model)) {
    state.issue(
      "invalid-constant",
      model,
      "A @constant model is a non-template model extending the model that types its value",
    );
    return;
  }
  const properties: Record<string, Constant> = Object.create(null) as Record<string, Constant>;
  const members = [...model.properties.values()].sort((left, right) =>
    compareText(left.name, right.name),
  );
  let complete = true;
  for (const property of members) {
    inspectType(state, property);
    const expression =
      property.node?.kind === SyntaxKind.ModelProperty ? property.node.value : undefined;
    const value = valueOf(state, property.type, expression, property);
    if (value === undefined) complete = false;
    else properties[property.name] = value;
  }
  const id = getTypeName(model);
  const declaration = declareNode(state, model, id, publicName(state, model), true);
  const use = state.resolvers.use(base, id, declaration.name, model);
  if (complete)
    state.constants.push({
      declaration,
      value: { kind: "object", properties },
      use,
      target: model,
    });
}

/**
 * Every `@constant` value checked against its type once the graph is complete
 * @param state - Normalization state holding the pending values
 * @returns Normalized values sorted by stable identity
 */
export function completeConstants(state: CompileState): ContractConstant[] {
  const issue: IssueSink = (_code, target, reason, subject) =>
    state.issue("invalid-constant", target, reason, subject);
  return state.constants
    .map(({ declaration, value, use, target }) => {
      const normalized = normalizeDefault(value, use, state.types);
      validateDefault(normalized, use, state.types, target, issue);
      validateDefaultExpansion(normalized, use, state.types, target, issue);
      const { exported: _exported, ...named } = declaration;
      return { ...named, type: use, value: normalized };
    })
    .sort((left, right) => compareText(left.id, right.id));
}
