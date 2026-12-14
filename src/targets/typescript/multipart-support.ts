/** Client helpers used only by operations with a multipart/form-data request body */
export const clientMultipartSource = String.raw`/** One part of a multipart/form-data body as the client declares it: wire member, logical field, kind and repetition */
type FormPart = readonly [member: string, field: string, kind: "text" | "json" | "file", repeated: boolean];

/** Logical file part value */
interface FormFile {
  /** Part Content-Type */
  readonly contentType: string;
  /** Content-Disposition filename */
  readonly filename?: string;
  /** Part body */
  readonly contents: C.ByteSequence;
}

/** Media type without parameters, the only Content-Type spelling of a file part */
const formMediaType = /^[!#$%&'*+.^_${"`"}|~0-9A-Za-z-]+\/[!#$%&'*+.^_${"`"}|~0-9A-Za-z-]+$/;

/**
 * Text that a quoted Content-Disposition value carries unchanged
 * @param text - Candidate filename
 * @returns Whether the text holds no quote, backslash or control character
 */
function formQuotable(text: string): boolean {
  for (const char of text) if (char < " " || char === "\u007f" || char === '"' || char === "\\") return false;
  return true;
}

/**
 * Position of a byte sequence
 * @param haystack - Searched bytes
 * @param needle - Sought bytes
 * @returns First index, or -1 when absent
 */
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  search: for (let index = 0; index + needle.length <= haystack.length; index++) {
    for (let offset = 0; offset < needle.length; offset++) if (haystack[index + offset] !== needle[offset]) continue search;
    return index;
  }
  return -1;
}

/**
 * multipart/form-data body of the remaining parameters, one part per value and per file of a repeated file part
 * @param wire - Wire representation of the input
 * @param input - Logical input holding the file part values
 * @param parts - Declared parts in canonical order
 * @returns Content-Type with its boundary and the body, absent when a filename or file Content-Type has no wire form
 * @throws {@link C.ContractDefect} Representation without a JSON document
 */
function multipartForm(wire: Record<string, unknown>, input: Record<string, unknown>, parts: readonly FormPart[]): { readonly contentType: string; readonly bytes: Uint8Array<ArrayBuffer> } | undefined {
  const encoder = new TextEncoder();
  const entries: (readonly [string, Uint8Array])[] = [];
  const head = (member: string, contentType: string, filename?: string): string =>
    'Content-Disposition: form-data; name="' + member + '"' + (filename === undefined ? "" : '; filename="' + filename + '"') + "\r\nContent-Type: " + contentType + "\r\n\r\n";
  for (const [member, field, kind, repeated] of parts) {
    if (!Object.hasOwn(wire, member)) continue;
    if (kind !== "file") {
      const text = kind === "text" ? wireText(wire, member)! : C.stringifyJson(wire[member]);
      entries.push([head(member, kind === "text" ? "text/plain; charset=utf-8" : "application/json"), encoder.encode(text)]);
      continue;
    }
    const files = (repeated ? input[field] : [input[field]]) as readonly FormFile[];
    for (const file of files) {
      if (!formMediaType.test(file.contentType) || (file.filename !== undefined && !formQuotable(file.filename))) return undefined;
      entries.push([head(member, file.contentType, file.filename), file.contents.toUint8Array()]);
    }
  }
  let boundary = "";
  for (let attempt = 0; boundary === ""; attempt++) {
    const candidate = encoder.encode("--contract-generator-" + attempt);
    if (entries.every(([, body]) => indexOfBytes(body, candidate) < 0)) boundary = "contract-generator-" + attempt;
  }
  const chunks: Uint8Array[] = [];
  for (const [text, body] of entries) chunks.push(encoder.encode("--" + boundary + "\r\n" + text), body, encoder.encode("\r\n"));
  chunks.push(encoder.encode("--" + boundary + "--\r\n"));
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { contentType: "multipart/form-data; boundary=" + boundary, bytes };
}
`;

/** Provider helpers used only by operations with a multipart/form-data request body */
export const providerMultipartSource = String.raw`/** How a received part becomes a wire member: text spelled like a placement, JSON document or file object, with repetition and the largest accepted part body */
type FormPartReading = readonly [kind: "text" | "token" | "json" | "file", repeated: boolean, maxBytes?: number];

/** One received part */
interface ReceivedPart {
  /** Content-Disposition name */
  readonly name: string;
  /** Content-Disposition filename */
  readonly filename: string | undefined;
  /** Part Content-Type */
  readonly contentType: string | undefined;
  /** Part body */
  readonly body: Uint8Array;
}

/** Boundary characters of RFC 2046 */
const boundaryPattern = /^[0-9A-Za-z'()+_,\-./:=? ]{0,69}[0-9A-Za-z'()+_,\-./:=?]$/;

/** One Content-Disposition parameter with a quoted or token value */
const dispositionParameter = /^\s*;\s*([!#$&+\-.^_${"`"}|~0-9A-Za-z]+)\s*=\s*(?:"([^"]*)"|([^\s;"]+))/;

/**
 * Boundary parameter of a multipart Content-Type
 * @param contentType - Request Content-Type header value
 * @returns Unquoted boundary, absent when missing or malformed
 */
function formBoundary(contentType: string | null): string | undefined {
  for (const parameter of (contentType ?? "").split(";").slice(1)) {
    const at = parameter.indexOf("=");
    if (at < 0 || parameter.slice(0, at).trim().toLowerCase() !== "boundary") continue;
    const raw = parameter.slice(at + 1).trim();
    const value = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
    return boundaryPattern.test(value) ? value : undefined;
  }
  return undefined;
}

/**
 * Position of a byte sequence at or after an offset
 * @param haystack - Searched bytes
 * @param needle - Sought bytes
 * @param from - First candidate index
 * @returns First index, or -1 when absent
 */
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  search: for (let index = from; index + needle.length <= haystack.length; index++) {
    for (let offset = 0; offset < needle.length; offset++) if (haystack[index + offset] !== needle[offset]) continue search;
    return index;
  }
  return -1;
}

/**
 * Headers of one part: a form-data Content-Disposition with a name and an optional Content-Type, other fields ignored
 * @param text - Header block without the terminating empty line
 * @returns Part identity, absent when malformed
 */
function partHeaders(text: string): Omit<ReceivedPart, "body"> | undefined {
  let disposition: string | undefined;
  let contentType: string | undefined;
  for (const line of text.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) return undefined;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (name === "content-disposition") {
      if (disposition !== undefined) return undefined;
      disposition = value;
    } else if (name === "content-type") {
      if (contentType !== undefined) return undefined;
      contentType = value;
    }
  }
  if (disposition === undefined) return undefined;
  const semicolon = disposition.indexOf(";");
  if (semicolon < 0 || disposition.slice(0, semicolon).trim().toLowerCase() !== "form-data") return undefined;
  const parameters = new Map<string, string>();
  let rest = disposition.slice(semicolon);
  while (rest.trim() !== "") {
    const match = dispositionParameter.exec(rest);
    if (match === null) return undefined;
    const key = match[1]!.toLowerCase();
    if (parameters.has(key)) return undefined;
    parameters.set(key, match[2] ?? match[3]!);
    rest = rest.slice(match[0].length);
  }
  const name = parameters.get("name");
  return name === undefined ? undefined : { name, filename: parameters.get("filename"), contentType };
}

/**
 * Parts of a multipart/form-data body without preamble, each delimited by CRLF and the boundary
 * @param contentType - Request Content-Type header value
 * @param bytes - Complete request body
 * @returns Parts in body order, absent when malformed
 */
function formParts(contentType: string | null, bytes: Uint8Array): readonly ReceivedPart[] | undefined {
  const boundary = formBoundary(contentType);
  if (boundary === undefined) return undefined;
  const encoder = new TextEncoder();
  const delimiter = encoder.encode("\r\n--" + boundary);
  const headEnd = encoder.encode("\r\n\r\n");
  if (indexOfBytes(bytes, delimiter.subarray(2), 0) !== 0) return undefined;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: ReceivedPart[] = [];
  let at = delimiter.length - 2;
  while (!(bytes[at] === 0x2d && bytes[at + 1] === 0x2d)) {
    if (bytes[at] !== 0x0d || bytes[at + 1] !== 0x0a) return undefined;
    const end = indexOfBytes(bytes, headEnd, at + 2);
    if (end < 0) return undefined;
    const headers = Result.wrap<string, unknown>(() => decoder.decode(bytes.subarray(at + 2, end)));
    const identity = headers.isOk() ? partHeaders(headers.value) : undefined;
    const close = indexOfBytes(bytes, delimiter, end + 4);
    if (identity === undefined || close < 0) return undefined;
    parts.push({ ...identity, body: bytes.slice(end + 4, close) });
    at = close + delimiter.length;
  }
  return parts;
}

/**
 * Wire parameter object of a multipart/form-data body
 * @param contentType - Request Content-Type header value
 * @param bytes - Complete request body
 * @param readings - Declared parts by wire member
 * @returns Wire parameters where an undeclared part is a null member reported as unknown, or the violation of a malformed body, a duplicated part or a malformed value
 */
function readForm(contentType: string | null, bytes: Uint8Array, readings: Readonly<Record<string, FormPartReading>>): Result<Record<string, unknown>, InvalidInput> {
  const parts = formParts(contentType, bytes);
  if (parts === undefined) return invalidInput([{ path: "", rule: "format" }]);
  const parameters = Object.create(null) as Record<string, unknown>;
  for (const [member, [, repeated]] of Object.entries(readings)) if (repeated) parameters[member] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const part of parts) {
    const reading = Object.hasOwn(readings, part.name) ? readings[part.name] : undefined;
    if (reading?.[2] !== undefined && part.body.length > reading[2])
      return invalidInput([{ path: memberPointer(part.name) + (reading[1] ? "/" + (parameters[part.name] as unknown[]).length : ""), rule: "maxBytes" }]);
    if (reading === undefined || !reading[1]) {
      if (Object.hasOwn(parameters, part.name)) return invalidInput([{ path: memberPointer(part.name), rule: "format" }]);
      parameters[part.name] = null;
    }
    if (reading === undefined) continue;
    const [kind, repeated] = reading;
    if (kind === "file") {
      const file = Object.assign(Object.create(null) as Record<string, unknown>, { contentType: part.contentType ?? "text/plain", contents: part.body }, part.filename === undefined ? {} : { filename: part.filename });
      if (repeated) (parameters[part.name] as unknown[]).push(file);
      else parameters[part.name] = file;
      continue;
    }
    if (kind === "json") {
      const parsed = C.parseJsonBytes(part.body);
      if (parsed.isErr()) return invalidInput(parsed.error.map((violation) => ({ path: memberPointer(part.name) + violation.path, rule: violation.rule })));
      parameters[part.name] = parsed.value;
      continue;
    }
    const text = Result.wrap<string, unknown>(() => decoder.decode(part.body));
    if (text.isErr()) return invalidInput([{ path: memberPointer(part.name), rule: "format" }]);
    delete parameters[part.name];
    const violations = placeParameter(parameters, part.name, text.value, { text: kind === "text", encoded: false });
    if (violations !== undefined) return invalidInput(violations);
  }
  return Ok(parameters);
}
`;
