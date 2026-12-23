import type { Operation, ScalarKind } from "../model/contract-model.js";
import { placeholderName } from "../model/route-precedence.js";
import type { CompileState } from "./compile-state.js";
import { checkConstantConstraints } from "./constant-constraints.js";
import { intersectConstraints } from "./constraint-intersection.js";

/** Scalars whose every accepted path value spells at least one ASCII digit */
const integerScalars: ReadonlySet<ScalarKind> = new Set(["int32", "int64", "uint64", "integer"]);

/**
 * Contract-wide operation and transport identity uniqueness
 * @param state - Normalization state receiving the failures
 * @param operations - Complete normalized public operations
 */
export function checkOperationIdentities(
  state: CompileState,
  operations: readonly Operation[],
): void {
  const names = new Set<string>();
  const commands = new Set<string>();
  const routed: Operation[] = [];
  for (const operation of operations) {
    const target = state.targetAt(operation.origin);
    const key = operation.name.toLowerCase();
    if (names.has(key))
      state.issue(
        "naming-conflict",
        target,
        `Multiple operations generate the name ${operation.name}`,
        operation.id,
      );
    names.add(key);
    if (operation.ipc) {
      if (commands.has(operation.ipc.command))
        state.issue(
          "duplicate-ipc-command",
          target,
          `Multiple operations use command ${JSON.stringify(operation.ipc.command)}`,
          operation.id,
        );
      commands.add(operation.ipc.command);
    }
    if (operation.http) {
      for (const other of routed) reportRouteCollision(state, other, operation);
      routed.push(operation);
    }
  }
  checkWriteBackSources(state, operations);
}

/**
 * Write-back sources that a generated client of the same binding can observe
 * @param state - Normalization state receiving the failures
 * @param operations - Complete normalized public operations
 */
function checkWriteBackSources(state: CompileState, operations: readonly Operation[]): void {
  const byId = new Map(operations.map((operation) => [operation.id, operation]));
  for (const operation of operations) {
    for (const sourceId of operation.writeBackOf ?? []) {
      const source = byId.get(sourceId);
      const observable =
        source !== undefined &&
        (operation.http === undefined || source.http !== undefined) &&
        (operation.ipc === undefined || source.ipc !== undefined);
      if (!observable)
        state.issue(
          "invalid-write-back",
          state.targetAt(operation.origin),
          `@writeBack source ${sourceId} is not a public operation published over every binding of this operation`,
          operation.id,
        );
    }
  }
}

/**
 * Ambiguity of two HTTP routes that can match the same request
 * @param state - Normalization state receiving the failure
 * @param earlier - Previously registered HTTP operation
 * @param later - Newly registered HTTP operation
 */
function reportRouteCollision(state: CompileState, earlier: Operation, later: Operation): void {
  if (!earlier.http || !later.http || earlier.http.method !== later.http.method) return;
  if (!routesOverlap(state, earlier, later)) return;
  state.issue(
    "ambiguous-http-route",
    state.targetAt(later.origin),
    `HTTP routes for ${earlier.id} and ${later.id} can match the same request`,
    later.id,
  );
}

/**
 * Whether two routes of the same method can both claim one request
 *
 * Generated providers try a literal segment before a placeholder segment at the first position
 * where two routes differ (`compareRoutes`). The routes are therefore told apart when the
 * placeholder at that position provably rejects the literal; a proof at a later position would
 * not stop the literal route from taking a request the placeholder route accepts.
 * @param state - Normalization state holding the resolved declarations
 * @param left - First HTTP operation
 * @param right - Second HTTP operation
 * @returns Equal segment counts and equal literal pairs, without a provably excluded literal at the first literal-placeholder pair
 */
function routesOverlap(state: CompileState, left: Operation, right: Operation): boolean {
  const leftSegments = left.http!.path.split("/");
  const rightSegments = right.http!.path.split("/");
  if (leftSegments.length !== rightSegments.length) return false;
  let decided = false;
  let separated = false;
  for (const [index, leftSegment] of leftSegments.entries()) {
    const rightSegment = rightSegments[index]!;
    const leftPlaceholder = placeholderName(leftSegment);
    const rightPlaceholder = placeholderName(rightSegment);
    if (leftPlaceholder === undefined && rightPlaceholder === undefined) {
      if (leftSegment !== rightSegment) return false;
    } else if ((leftPlaceholder === undefined) !== (rightPlaceholder === undefined) && !decided) {
      decided = true;
      separated =
        leftPlaceholder === undefined
          ? excludesLiteral(state, right, rightPlaceholder!, leftSegment)
          : excludesLiteral(state, left, leftPlaceholder, rightSegment);
    }
  }
  return !separated;
}

/**
 * Whether a path placeholder rejects the value a literal segment would give it in every output
 *
 * Every generated provider percent-decodes a captured segment before validation. A string
 * scalar rejects the value when its length, UUID format or pattern does, judged by the same
 * checks as a provider default. An integer scalar rejects a value without an ASCII digit,
 * because no integer spelling lacks one. Any other domain is not judged and keeps the routes
 * ambiguous.
 * @param state - Normalization state holding the resolved declarations
 * @param operation - Operation owning the placeholder
 * @param placeholder - Placeholder name, which is the wire name of a path placement
 * @param literal - Literal segment of the other route as written in the template
 * @returns True only when the placeholder provably rejects the literal
 */
function excludesLiteral(
  state: CompileState,
  operation: Operation,
  placeholder: string,
  literal: string,
): boolean {
  const placement = operation.http!.parameters.find(
    (parameter) => parameter.location === "path" && parameter.wireName === placeholder,
  );
  const input = state.types.get(operation.input);
  if (placement === undefined || input?.kind !== "object") return false;
  const field = input.fields.find((candidate) => candidate.name === placement.parameter);
  const type = field && state.types.get(field.type.id);
  if (field === undefined || type?.kind !== "scalar") return false;
  const value = decodedSegment(literal);
  if (value === undefined) return false;
  if (integerScalars.has(type.scalar)) return !/[0-9]/.test(value);
  if (type.scalar !== "string") return false;
  const constraints = intersectConstraints(
    type.constraints,
    field.type.constraints,
    state.targetAt(field.origin),
    () => undefined,
  );
  return checkConstantConstraints({ kind: "string", value }, constraints, "").length > 0;
}

/**
 * Captured value of a literal segment after provider percent-decoding
 * @param literal - Literal segment as written in the template
 * @returns Decoded text, or undefined for a malformed escape that the outputs decode differently
 * @throws {@link Error} Failure that is not a malformed escape
 */
function decodedSegment(literal: string): string | undefined {
  try {
    return decodeURIComponent(literal);
  } catch (cause) {
    if (cause instanceof URIError) return undefined;
    throw cause;
  }
}
