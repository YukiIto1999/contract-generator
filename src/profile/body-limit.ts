import type { Namespace } from "@typespec/compiler";
import type { HttpBody } from "../model/binding-model.js";
import type { BindingContext } from "./binding-context.js";
import type { CompileState } from "./compile-state.js";
import type { IssueSink } from "./issue-sink.js";
import { bodyLimitMetadata, type Applied } from "./metadata.js";

/**
 * Request body limit of the operation: its own declaration, otherwise the declaration of the nearest enclosing namespace
 * @param context - Binding context of the operation
 * @param body - Compiled body placement whose part limits must fit inside the body limit
 * @returns Largest accepted request body in bytes, or undefined when nothing declares one or the effective declaration is invalid
 */
export function compileBodyLimit(context: BindingContext, body: HttpBody): number | undefined {
  const { operation, program } = context;
  let declarations = bodyLimitMetadata(program, operation);
  checkBodyLimitDeclarations(context.issue, declarations);
  for (
    let scope = operation.interface?.namespace ?? operation.namespace;
    declarations.length === 0 && scope !== undefined;
    scope = scope.namespace
  )
    declarations = bodyLimitMetadata(program, scope);
  const maxBytes = declarations[0]?.value;
  if (maxBytes === undefined || !isByteCount(maxBytes)) return undefined;
  if (body.kind === "multipart")
    for (const part of body.parts)
      if (part.maxBytes !== undefined && part.maxBytes > maxBytes)
        context.issue(
          "part-limit-exceeds-body-limit",
          context.metadata.multipart[0]!.target,
          `The size limit of part ${JSON.stringify(part.parameter)} exceeds the request body limit ${maxBytes}, so it can never apply`,
        );
  return maxBytes;
}

/**
 * Validation of the request body limit declarations of one namespace, whether or not an operation inherits them
 * @param state - Normalization state receiving the failures
 * @param namespace - Namespace enclosing public operations, visited once
 */
export function checkNamespaceBodyLimit(state: CompileState, namespace: Namespace): void {
  checkBodyLimitDeclarations(state.issue, bodyLimitMetadata(state.program, namespace));
}

/**
 * Validation of every request body limit declaration on one target
 * @param issue - Failure accumulator
 * @param declarations - Declarations on one operation or namespace
 */
function checkBodyLimitDeclarations(
  issue: IssueSink,
  declarations: readonly Applied<number>[],
): void {
  for (const duplicate of declarations.slice(1))
    issue(
      "duplicate-body-limit",
      duplicate.target,
      "An operation or namespace declares @httpBodyLimit at most once",
    );
  for (const declaration of declarations)
    if (!isByteCount(declaration.value))
      issue(
        "invalid-body-limit",
        declaration.target,
        "The request body limit must be a positive number of bytes",
      );
}

/**
 * Whether a declared limit is a positive whole number of bytes
 * @param maxBytes - Declared limit
 * @returns Whether the value can bound a request body
 */
function isByteCount(maxBytes: number): boolean {
  return Number.isSafeInteger(maxBytes) && maxBytes >= 1;
}
