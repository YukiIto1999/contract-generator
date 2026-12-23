import type { DiagnosticTarget, Namespace } from "@typespec/compiler";
import type { ArrayType, ContractType, TypeUse } from "../model/contract-model.js";
import type { CompileState } from "./compile-state.js";
import { childUses } from "./domains.js";
import { depthLimitMetadata } from "./metadata.js";

/**
 * Nesting limit of a contract that declares none, unless its types nest deeper
 *
 * The headroom above the types admits unknown members that a later sender nests deeper,
 * so adding a member does not make the receiver refuse the document.
 * 64 equals the default MaxDepth of System.Text.Json, so a contract without a declaration
 * accepts the nesting that a default .NET JSON reader accepts.
 */
const defaultDepthLimit = 64;

/**
 * JSON nesting limit of the contract: the declared limit, or the default limit raised to the nesting its types admit
 *
 * A contract with a recursive type admits unbounded nesting and must declare the limit.
 * A declared limit must admit every value of the types that do not recurse and the smallest value of each recursive type.
 * @param state - Normalization state holding the complete type graph and receiving failures
 * @param namespace - Selected namespace
 * @returns Positive nesting depth, or undefined after reporting why no limit applies
 */
export function compileDepthLimit(state: CompileState, namespace: Namespace): number | undefined {
  const declared = declaredDepthLimit(state, namespace);
  if (declared === null) return undefined;
  const shape = shapeDepth(state.types);
  if (declared === undefined) {
    if (shape.recursive === undefined) return Math.max(defaultDepthLimit, shape.depth);
    state.issue(
      "missing-depth-limit",
      state.targetAt(shape.recursive.origin),
      "A recursive type admits unbounded JSON nesting; declare the deepest accepted nesting with @@jsonDepthLimit on the namespace",
    );
    return undefined;
  }
  if (declared.maxDepth < shape.depth) {
    state.issue(
      "insufficient-depth-limit",
      declared.target,
      `The JSON depth limit must admit the nesting of ${shape.depth} that the values of non-recursive types and the smallest values of recursive types reach`,
    );
    return undefined;
  }
  return declared.maxDepth;
}

/**
 * Declaration on the selected namespace or its nearest declaring ancestor
 * @param state - Normalization state receiving declaration failures
 * @param namespace - Selected namespace
 * @returns The declaration, undefined when none exists, or null after reporting an invalid one
 */
function declaredDepthLimit(
  state: CompileState,
  namespace: Namespace,
): { readonly maxDepth: number; readonly target: DiagnosticTarget } | undefined | null {
  let declarations = depthLimitMetadata(state.program, namespace);
  for (
    let scope = namespace.namespace;
    declarations.length === 0 && scope !== undefined;
    scope = scope.namespace
  )
    declarations = depthLimitMetadata(state.program, scope);
  const [declaration, duplicate] = declarations;
  if (declaration === undefined) return undefined;
  if (duplicate !== undefined) {
    state.issue(
      "duplicate-depth-limit",
      duplicate.target,
      "A namespace declares @jsonDepthLimit at most once",
    );
    return null;
  }
  if (!Number.isSafeInteger(declaration.value) || declaration.value < 1) {
    state.issue(
      "invalid-depth-limit",
      declaration.target,
      "The JSON depth limit must be a positive nesting depth",
    );
    return null;
  }
  return { maxDepth: declaration.value, target: declaration.target };
}

/**
 * Deepest nesting of arrays and objects that a value of any non-recursive type reaches,
 * raised to the nesting of the smallest value of every recursive type
 * @param types - Complete normalized type graph
 * @returns At least one level, the nesting every declared limit must admit, and a type on a cycle when one exists,
 * preferring a declared object or union over an array whose origin may be the compiler's template
 */
function shapeDepth(types: ReadonlyMap<string, ContractType>): {
  readonly depth: number;
  readonly recursive?: ContractType;
} {
  const deepest = deepestDepths(types);
  const least = leastDepths(types);
  let depth = 1;
  for (const type of types.values()) {
    const reached = deepest.depths.get(type.id)!;
    const required = Number.isFinite(reached) ? reached : least.get(type.id)!;
    if (Number.isFinite(required)) depth = Math.max(depth, required);
  }
  return deepest.recursive === undefined ? { depth } : { depth, recursive: deepest.recursive };
}

/**
 * Element of an array use that a value can hold, absent when the effective cardinality admits no element
 * @param array - Array type of the use
 * @param use - Use of the array with its own cardinality restrictions
 * @returns The element use, or undefined for an array that is always empty
 */
function heldElement(array: ArrayType, use?: TypeUse): TypeUse | undefined {
  const maxItems = Math.min(
    array.constraints.maxItems ?? Number.POSITIVE_INFINITY,
    use?.constraints.maxItems ?? Number.POSITIVE_INFINITY,
  );
  return maxItems === 0 ? undefined : array.element;
}

/**
 * Deepest nesting that a value of each type reaches, infinite for a type that reaches a cycle
 * @param types - Complete normalized type graph
 * @returns Nesting per type identity and a type on a cycle when one exists
 */
function deepestDepths(types: ReadonlyMap<string, ContractType>): {
  readonly depths: ReadonlyMap<string, number>;
  readonly recursive?: ContractType;
} {
  const depths = new Map<string, number>();
  const active: ContractType[] = [];
  let recursive: ContractType | undefined;
  const visit = (type: ContractType): number => {
    const known = depths.get(type.id);
    if (known !== undefined) return known;
    const entry = active.indexOf(type);
    if (entry !== -1) {
      const cycle = active.slice(entry);
      recursive ??= cycle.find((member) => member.kind !== "array") ?? type;
      return Number.POSITIVE_INFINITY;
    }
    active.push(type);
    let nested = 0;
    for (const use of type.kind === "array" ? [heldElement(type)] : childUses(type)) {
      const child = use && types.get(use.id);
      if (child === undefined) continue;
      nested = Math.max(
        nested,
        child.kind === "array" && heldElement(child, use) === undefined ? 1 : visit(child),
      );
    }
    active.pop();
    const depth = (type.kind === "object" || type.kind === "array" ? 1 : 0) + nested;
    depths.set(type.id, depth);
    return depth;
  };
  for (const type of types.values()) visit(type);
  return recursive === undefined ? { depths } : { depths, recursive };
}

/**
 * Nesting of the smallest finite value of each type, infinite for a type without one
 *
 * Absent optional members, null and empty arrays end a value, so a recursive type's smallest value stays finite
 * unless every path through it is required; the values only shrink from infinity, so the iteration reaches a fixed point.
 * @param types - Complete normalized type graph
 * @returns Nesting per type identity
 */
function leastDepths(types: ReadonlyMap<string, ContractType>): ReadonlyMap<string, number> {
  const least = new Map<string, number>(
    [...types.keys()].map((id) => [id, Number.POSITIVE_INFINITY]),
  );
  const ofUse = (use: TypeUse): number => {
    if (use.nullable) return 0;
    const type = types.get(use.id);
    if (type === undefined) return Number.POSITIVE_INFINITY;
    if (type.kind !== "array") return least.get(type.id)!;
    return ofArray(type, use);
  };
  const ofArray = (array: ArrayType, use?: TypeUse): number => {
    const minItems = Math.max(array.constraints.minItems ?? 0, use?.constraints.minItems ?? 0);
    return 1 + (minItems > 0 ? ofUse(array.element) : 0);
  };
  const ofType = (type: ContractType): number => {
    switch (type.kind) {
      case "object":
        return (
          1 +
          Math.max(
            0,
            ...type.fields.filter((field) => !field.optional).map((field) => ofUse(field.type)),
          )
        );
      case "array":
        return ofArray(type);
      case "union":
        return Math.min(...type.variants.map((variant) => ofUse(variant.type)));
      case "scalar":
      case "enum":
      case "literal":
        return 0;
    }
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const type of types.values()) {
      const depth = ofType(type);
      if (depth < least.get(type.id)!) {
        least.set(type.id, depth);
        changed = true;
      }
    }
  }
  return least;
}
