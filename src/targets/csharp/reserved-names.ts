/** Namespace below the contract namespace that holds the generated runtime */
export const runtimeNamespace = "Runtime";

/** Compilation-unit alias of the runtime namespace; an alias-qualified name looks up aliases only, so no declaration hides it */
export const runtimeAlias = "ContractRuntime";

/** Namespaces below the contract namespace and the generated constants class, which a contract declaration of the same name would conflict with */
export const reservedNames: ReadonlySet<string> = new Set([
  runtimeNamespace,
  "Provider",
  "Client",
  "ContractConstants",
]);
