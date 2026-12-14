/** Keywords after which a slash opens a regular expression rather than dividing */
const regexPrecedingWords: ReadonlySet<string> = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "yield",
  "await",
  "instanceof",
]);

/** Identifier or comment token of generated source */
interface IdentifierToken {
  /** Identifier, or comment whose wording may name a contract declaration */
  readonly kind: "identifier" | "comment";
  /** Offset of the first character */
  readonly start: number;
  /** Offset after the last character */
  readonly end: number;
  /** Token text */
  readonly text: string;
}

/** Single pass over generated TypeScript that tracks template nesting and regular-expression position */
class Scanner {
  /** Identifier and comment tokens found so far */
  private readonly tokens: IdentifierToken[] = [];
  /** Brace depths at which an open template substitution resumes its template text */
  private readonly templates: number[] = [];
  /** Current brace depth */
  private depth = 0;
  /** Kind of the previous significant token, which decides whether a slash opens a regular expression */
  private previous = "";
  /** Offset of the next unread character */
  private index = 0;

  /**
   * Scanner positioned at the start of a module
   * @param source - Generated module text
   */
  constructor(private readonly source: string) {}

  /**
   * Identifier tokens outside strings, template text and regular expressions, and the comments
   * @returns Identifier and comment tokens in source order
   */
  scan(): readonly IdentifierToken[] {
    while (this.index < this.source.length) this.step();
    return this.tokens;
  }

  /** Consumption of one token or one character */
  private step(): void {
    const { source } = this;
    const char = source[this.index]!;
    const next = source[this.index + 1];
    if (/\s/.test(char)) this.index++;
    else if (char === "/" && (next === "/" || next === "*")) this.comment(next);
    else if (char === '"' || char === "'") {
      this.index = quotedEnd(source, this.index, char);
      this.previous = "string";
    } else if (char === "`") {
      this.index++;
      this.templateText();
    } else if (/[A-Za-z_$]/.test(char)) this.word();
    else if (/\d/.test(char)) {
      while (this.index < source.length && /[\w.]/.test(source[this.index]!)) this.index++;
      this.previous = "identifier";
    } else if (
      char === "/" &&
      !["identifier", "string", ")", "]", "}", "`"].includes(this.previous)
    ) {
      this.index = regexEnd(source, this.index);
      this.previous = "identifier";
    } else this.punctuation(char);
  }

  /**
   * Line or block comment token
   * @param kind - Second character of the opening, `/` or `*`
   */
  private comment(kind: string): void {
    const start = this.index;
    this.index =
      kind === "/"
        ? lineEnd(this.source, start)
        : this.source.indexOf("*/", start + 2) + 2 || this.source.length;
    this.tokens.push({
      kind: "comment",
      start,
      end: this.index,
      text: this.source.slice(start, this.index),
    });
  }

  /** Identifier or keyword token */
  private word(): void {
    const start = this.index;
    while (this.index < this.source.length && /[\w$]/.test(this.source[this.index]!)) this.index++;
    const text = this.source.slice(start, this.index);
    this.tokens.push({ kind: "identifier", start, end: this.index, text });
    this.previous = regexPrecedingWords.has(text) ? "(" : "identifier";
  }

  /**
   * Punctuation, resuming template text when a brace closes a substitution
   * @param char - Punctuation character
   */
  private punctuation(char: string): void {
    this.index++;
    if (char === "{") this.depth++;
    else if (char === "}") {
      this.depth--;
      if (this.templates.at(-1) === this.depth) {
        this.templates.pop();
        this.templateText();
        return;
      }
    }
    this.previous = char;
  }

  /** Template text up to its end or the next substitution */
  private templateText(): void {
    const { source } = this;
    while (this.index < source.length) {
      const char = source[this.index]!;
      if (char === "\\") this.index += 2;
      else if (char === "`") {
        this.index++;
        this.previous = "`";
        return;
      } else if (char === "$" && source[this.index + 1] === "{") {
        this.index += 2;
        this.templates.push(this.depth);
        this.depth++;
        this.previous = "{";
        return;
      } else this.index++;
    }
  }
}

/**
 * End of a line comment
 * @param source - Module text
 * @param start - Offset of the comment
 * @returns Offset of the terminating line break or the end of the text
 */
function lineEnd(source: string, start: number): number {
  const end = source.indexOf("\n", start);
  return end === -1 ? source.length : end;
}

/**
 * End of a quoted string literal
 * @param source - Module text
 * @param start - Offset of the opening quote
 * @param quote - Opening quote character
 * @returns Offset after the closing quote
 */
function quotedEnd(source: string, start: number, quote: string): number {
  let index = start + 1;
  while (index < source.length && source[index] !== quote) index += source[index] === "\\" ? 2 : 1;
  return index + 1;
}

/**
 * End of a regular expression literal including its flags
 * @param source - Module text
 * @param start - Offset of the opening slash
 * @returns Offset after the flags
 */
function regexEnd(source: string, start: number): number {
  let index = start + 1;
  let inClass = false;
  while (index < source.length) {
    const char = source[index]!;
    if (char === "\\") index += 2;
    else {
      index++;
      if (char === "[") inClass = true;
      else if (char === "]") inClass = false;
      else if (char === "/" && !inClass) break;
    }
  }
  while (index < source.length && /[\w$]/.test(source[index]!)) index++;
  return index;
}

/**
 * Exchange of each contract declaration name with the `$`-prefixed alias of the support name it collides with
 *
 * Rendering spells a colliding contract declaration `$Name` beside the support's own `Name`; the exchange
 * publishes the contract declaration under its own name and moves the support declaration to `$Name`.
 * Comments name the contract declaration by its own name, strings and template text keep their wording, and a
 * named import gains an alias instead of a rename.
 * @param source - Rendered module text
 * @param names - Support names that a contract declaration also takes
 * @param qualifier - Namespace import through which the module reaches the contract module, or undefined for the contract module itself
 * @returns Module text with every colliding pair exchanged
 */
export function swapAliases(
  source: string,
  names: ReadonlySet<string>,
  qualifier: string | undefined,
): string {
  if (names.size === 0) return source;
  const swapped = (text: string): string | undefined =>
    names.has(text)
      ? `$${text}`
      : text.startsWith("$") && names.has(text.slice(1))
        ? text.slice(1)
        : undefined;
  let result = "";
  let copied = 0;
  const prefixed = new RegExp(`\\$(${[...names].join("|")})(?![\\w$])`, "g");
  for (const token of new Scanner(source).scan()) {
    if (token.kind === "comment") {
      result += source.slice(copied, token.start) + token.text.replace(prefixed, "$1");
      copied = token.end;
      continue;
    }
    const replacement = swapped(token.text);
    if (replacement === undefined) continue;
    const line = source.slice(source.lastIndexOf("\n", token.start) + 1, token.start);
    const member = /(?<!\.\.)\.\s*$/.test(line);
    const qualified =
      qualifier !== undefined && new RegExp(`(?<![\\w$.])${qualifier}\\s*\\.\\s*$`).test(line);
    if (qualifier === undefined ? member : !qualified) continue;
    const imported = qualifier === undefined && /^import\s+(?:type\s+)?\{[^}]*$/.test(line);
    result +=
      source.slice(copied, token.start) +
      (imported ? `${token.text} as ${replacement}` : replacement);
    copied = token.end;
  }
  return result + source.slice(copied);
}
