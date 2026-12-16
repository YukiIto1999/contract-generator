import type { DecoratorContext, Model, Operation } from "@typespec/compiler";
import { authSchemeMetadata, operationMetadata } from "./metadata.js";

/**
 * API key credential scheme declaration
 * @param context - Compiler decorator application
 * @param target - Model naming the scheme
 * @param location - Where the key is presented
 * @param name - Header, query parameter or cookie name
 */
export function $httpApiKeyAuth(
  context: DecoratorContext,
  target: Model,
  location: string,
  name: string,
): void {
  authSchemeMetadata(context.program, target).push({
    value: { kind: "apiKey", location, name },
    target: context.decoratorTarget,
  });
}

/**
 * Bearer token credential scheme declaration
 * @param context - Compiler decorator application
 * @param target - Model naming the scheme
 */
export function $httpBearerAuth(context: DecoratorContext, target: Model): void {
  authSchemeMetadata(context.program, target).push({
    value: { kind: "bearer" },
    target: context.decoratorTarget,
  });
}

/**
 * One credential alternative of an HTTP route
 * @param context - Compiler decorator application
 * @param target - Operation requiring the credentials
 * @param schemes - Scheme models all presented together
 */
export function $httpSecurity(
  context: DecoratorContext,
  target: Operation,
  ...schemes: Model[]
): void {
  operationMetadata(context.program, target).security.push({
    value: schemes,
    target: context.decoratorTarget,
  });
}
