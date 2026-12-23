import type { DecoratorContext, Namespace, Operation } from "@typespec/compiler";
import { bodyLimitMetadata } from "./metadata.js";

/**
 * Request body limit retained for the operations it bounds
 * @param context - Compiler decorator application
 * @param target - Operation or namespace whose requests are bounded
 * @param maxBytes - Largest accepted request body in bytes
 */
export function $httpBodyLimit(
  context: DecoratorContext,
  target: Operation | Namespace,
  maxBytes: number,
): void {
  const declarations = bodyLimitMetadata(context.program, target);
  // A namespace declared in several places receives one augment declaration once per declaration
  if (declarations.some((declaration) => declaration.target === context.decoratorTarget)) return;
  declarations.push({ value: maxBytes, target: context.decoratorTarget });
}
