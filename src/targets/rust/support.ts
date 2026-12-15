/** Support declaration emitted only while generated code can reach it */
export interface Support {
  /** Reference form of the declaration within generated Rust code */
  readonly reaches: RegExp;
  /** Complete Rust declaration including its documentation */
  readonly source: string;
}

/** Syntax that references a support declaration */
export type SupportKind = "function" | "macro" | "type";

/** Support declaration identified by the Rust syntax that references it
 * @param name - Declared Rust identifier
 * @param source - Complete Rust declaration
 * @param kind - Call syntax, macro invocation or type naming that reaches the declaration
 * @returns Declaration with its own reachability test
 */
export function support(name: string, source: string, kind: SupportKind = "function"): Support {
  const reaches =
    kind === "function"
      ? `(?<![\\w.])(?<!fn )${name}\\(`
      : kind === "macro"
        ? `(?<!\\w)${name}!`
        : `\\b${name}\\b`;
  return { reaches: new RegExp(reaches), source };
}

/** Declarations reachable from generated code, in declaration order
 * @param body - Generated Rust that may reference support declarations
 * @param declarations - Candidate declarations in emission order
 * @returns Concatenated declarations whose absence would break compilation, so no dead helper survives
 */
export function reachable(body: string, declarations: readonly Support[]): string {
  const kept = new Set<Support>();
  for (let grew = true; grew;) {
    grew = false;
    const scope = `${body}\n${[...kept].map((declaration) => declaration.source).join("\n")}`
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n");
    for (const declaration of declarations) {
      if (kept.has(declaration) || !declaration.reaches.test(scope)) continue;
      kept.add(declaration);
      grew = true;
    }
  }
  return declarations
    .filter((declaration) => kept.has(declaration))
    .map((declaration) => declaration.source)
    .join("");
}

/** Module whose names a dependent crate imports explicitly */
export type Vocabulary = readonly [path: string, names: readonly string[], visibility?: "pub "];

/** Standard and shared vocabulary that a dependent crate names without qualification, so a
 * contract declaration reached through the types crate glob import never shadows it
 *
 * The transport names stay public because the dependent crate also re-exports the transport crate.
 * @param types - Generated types crate path
 * @param transport - Generated transport crate path
 * @returns Module paths with the names each one declares
 */
export function dependentVocabulary(types: string, transport: string): readonly Vocabulary[] {
  return [
    ["std::boxed", ["Box"]],
    ["std::option", ["Option"]],
    ["std::result", ["Result"]],
    ["std::string", ["String"]],
    ["std::vec", ["Vec"]],
    [
      `${types}::runtime`,
      ["Accepted", "Binding", "Diagnostic", "ExactNumber", "ValidationFailure", "Violation"],
    ],
    [
      transport,
      [
        "CancellationToken",
        "CommunicationFailure",
        "HandlerFailure",
        "Instant",
        "IpcTransport",
        "OperationFailure",
        "ProviderFailure",
      ],
      "pub ",
    ],
  ];
}

/** Explicit imports of the names a source uses without qualification
 * @param source - Generated Rust that may name the candidates
 * @param modules - Module paths with the names each one declares
 * @returns One use declaration per module that at least one name of the source reaches
 */
export function explicitImports(source: string, modules: readonly Vocabulary[]): string {
  const scope = source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  return modules
    .map(
      ([path, names, visibility = ""]) =>
        [
          path,
          names.filter((name) => new RegExp(`(?<![\\w:])${name}\\b`).test(scope)),
          visibility,
        ] as const,
    )
    .filter(([, used]) => used.length > 0)
    .map(
      ([path, used, visibility]) =>
        `${visibility}use ${path}::${used.length === 1 ? used[0] : `{${used.join(", ")}}`};\n`,
    )
    .join("");
}
