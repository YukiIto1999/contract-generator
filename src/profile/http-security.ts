import { getDoc, type DiagnosticTarget, type Model } from "@typespec/compiler";
import type { HttpSecurityScheme } from "../model/binding-model.js";
import { compareText } from "../model/ordering.js";
import type { BindingContext } from "./binding-context.js";
import { hasWhitespaceOrControl, headerToken } from "./http-tokens.js";
import { authSchemeMetadata, type AuthSchemeDeclaration } from "./metadata.js";

/** Scheme name an OpenAPI components key accepts */
const schemeName = /^[A-Za-z0-9._-]+$/;

/**
 * Credential alternatives of the HTTP route in canonical order
 * @param context - Binding context of the operation
 * @returns Validated alternatives, each with its schemes ordered by name
 */
export function compileSecurity(
  context: BindingContext,
): readonly (readonly HttpSecurityScheme[])[] {
  const alternatives: HttpSecurityScheme[][] = [];
  const seen = new Set<string>();
  for (const entry of context.metadata.security) {
    const schemes: HttpSecurityScheme[] = [];
    for (const model of entry.value) {
      const scheme = compileScheme(context, entry.target, model);
      if (scheme === undefined) continue;
      if (schemes.some((candidate) => candidate.name === scheme.name))
        context.issue(
          "duplicate-http-security-scheme",
          entry.target,
          `Scheme ${scheme.name} is listed more than once in one alternative`,
        );
      else schemes.push(scheme);
    }
    schemes.sort((left, right) => compareText(left.name, right.name));
    const key = schemes.map((scheme) => scheme.name).join(" ");
    if (seen.has(key))
      context.issue(
        "duplicate-http-security-alternative",
        entry.target,
        "The same credential alternative is declared more than once",
      );
    seen.add(key);
    alternatives.push(schemes);
  }
  return alternatives.sort((left, right) =>
    compareText(
      left.map((scheme) => scheme.name).join(" "),
      right.map((scheme) => scheme.name).join(" "),
    ),
  );
}

/**
 * One scheme model interpreted through its single scheme declaration
 * @param context - Binding context of the operation
 * @param target - Security requirement declaration
 * @param model - Model named by the requirement
 * @returns Validated scheme, or undefined when the model declares no usable scheme
 */
function compileScheme(
  context: BindingContext,
  target: DiagnosticTarget,
  model: Model,
): HttpSecurityScheme | undefined {
  const declarations = authSchemeMetadata(context.program, model);
  const declaration = declarations[0];
  if (declaration === undefined) {
    context.issue(
      "unknown-http-security-scheme",
      target,
      `Model ${model.name} is not marked @httpApiKeyAuth or @httpBearerAuth`,
    );
    return undefined;
  }
  if (declarations.length > 1)
    context.issue(
      "conflicting-http-security-scheme",
      declarations[1]!.target,
      `Model ${model.name} declares more than one credential scheme`,
    );
  if (!schemeName.test(model.name))
    context.issue(
      "invalid-http-security-scheme-name",
      model,
      "A credential scheme name must consist of letters, digits, dot, hyphen or underscore",
    );
  if (model.properties.size > 0)
    context.issue(
      "invalid-http-security-scheme",
      model,
      "A credential scheme model must not declare properties",
    );
  const registered = context.securitySchemes.get(model.name);
  if (registered !== undefined && registered !== model)
    context.issue(
      "duplicate-http-security-scheme-name",
      model,
      `Another model already publishes the credential scheme ${model.name}`,
    );
  context.securitySchemes.set(model.name, registered ?? model);
  const description = getDoc(context.program, model) ?? "";
  return declaration.value.kind === "bearer"
    ? { kind: "bearer", name: model.name, description }
    : apiKeyScheme(context, declaration.target, declaration.value, model.name, description);
}

/**
 * API key scheme with a location and a name the location can carry
 * @param context - Binding context of the operation
 * @param target - Scheme declaration
 * @param declaration - Declared location and name
 * @param name - Published scheme name
 * @param description - Scheme description
 * @returns Validated API key scheme, or undefined for an unknown location
 */
function apiKeyScheme(
  context: BindingContext,
  target: DiagnosticTarget,
  declaration: Extract<AuthSchemeDeclaration, { kind: "apiKey" }>,
  name: string,
  description: string,
): HttpSecurityScheme | undefined {
  const { location, name: wireName } = declaration;
  if (location !== "header" && location !== "query" && location !== "cookie") {
    context.issue(
      "invalid-http-security-location",
      target,
      "An API key location must be header or query or cookie",
    );
    return undefined;
  }
  const valid =
    location === "query"
      ? wireName !== "" && !hasWhitespaceOrControl(wireName)
      : headerToken.test(wireName.toLowerCase());
  if (!valid)
    context.issue(
      "invalid-http-security-name",
      target,
      location === "query"
        ? "An API key query parameter name must be nonempty text without whitespace or control characters"
        : `An API key ${location} name must be an HTTP token`,
    );
  return { kind: "apiKey", name, location, wireName, description };
}
