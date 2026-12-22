/** Failure vocabulary, host hooks and payload helpers of the generated provider module */
export const providerCoreSource = String.raw`/** Expected invalid external provider input */
export interface InvalidInput {
  /** Failure classification */
  readonly kind: "invalid-input";
  /** Located contract rule failures without received values */
  readonly violations: readonly C.Violation[];
  /** Unknown member locations without received values */
  readonly diagnostics: readonly C.Diagnostic[];
}

/** Expected absence of an operation route or command */
export interface NotFound {
  /** Failure classification */
  readonly kind: "not-found";
}

/**
 * Complete inbound request reader with host failure ownership
 * A read that the host cancelled rejects with the reason of the context signal, unchanged; only a failure of the transfer itself is the communication failure
 * A read given maxBytes stops once more than maxBytes bytes arrived and returns everything it read, longer than maxBytes, which the provider then rejects with the maxBytes rule; truncating to maxBytes would make the provider accept the truncated body
 */
export type RequestBodyReader = (request: Request, context: C.CallContext, maxBytes?: number) => AsyncResult<Uint8Array, C.CommunicationFailure>;

/** Provider collaborators shared by every generated operation function */
interface ProviderParts<Env> {
  /** Handwritten application adapters */
  readonly handlers: Handlers<Env>;
  /** Host-owned body reading and failure classification */
  readonly readBody: RequestBodyReader;
}

/**
 * Typed rejection of untrusted provider input
 * @param violations - Located contract rule failures
 * @param diagnostics - Unknown member locations from rejected input
 * @returns Expected inbound failure without handler dispatch
 */
function invalidInput(violations: readonly C.Violation[], diagnostics: readonly C.Diagnostic[] = []): Err<InvalidInput> {
  return Err({ kind: "invalid-input", violations, diagnostics });
}

/**
 * Binding representation of a handler payload after contract validation
 * @typeParam T - Payload type
 * @param codec - Outcome payload codec
 * @param value - Handler payload
 * @param binding - Binding interpretation
 * @returns Validated wire representation
 * @throws {@link C.ContractDefect} Payload that violates the contract
 */
function wirePayload<T>(codec: C.Codec<T>, value: T, binding: C.WireBinding): unknown {
  const encoded = codec.toWire(value, binding);
  if (encoded.isErr()) throw new C.ContractDefect("Invalid handler output", encoded.error);
  return encoded.value;
}

/**
 * Raw bytes of a handler payload after contract validation
 * @param codec - Bytes payload codec
 * @param value - Handler payload
 * @returns Independent copy of the validated bytes
 * @throws {@link C.ContractDefect} Payload that violates the contract
 */
function rawPayload(codec: C.Codec<C.ByteSequence>, value: C.ByteSequence): Uint8Array<ArrayBuffer> {
  const checked = codec.create(value);
  if (checked.isErr()) throw new C.ContractDefect("Invalid handler output", checked.error.violations);
  return checked.value.value.toUint8Array();
}

/**
 * Validated owned payload of a handler result
 * @typeParam T - Payload type
 * @param codec - Outcome payload codec
 * @param value - Handler payload
 * @returns Owned immutable payload
 * @throws {@link C.ContractDefect} Payload that violates the contract
 */
function checkedPayload<T>(codec: C.Codec<T>, value: T): T {
  const checked = codec.create(value);
  if (checked.isErr()) throw new C.ContractDefect("Invalid handler output", checked.error.violations);
  return checked.value.value;
}
`;

/** Failure union and request helpers used only by operations published over HTTP */
export const providerHttpSource = String.raw`/** Expected failures of inbound HTTP handling */
export type HttpFailure = InvalidInput | NotFound | C.CommunicationFailure;

/** How a placed parameter value is read from the request */
interface Placement {
  /** Whether the wire value is the text itself rather than a JSON token */
  readonly text: boolean;
  /** Whether the text is percent-encoded */
  readonly encoded: boolean;
}

/**
 * Media type without parameters in canonical case
 * @param value - Content-Type header value
 * @returns Case-insensitive essence, absent without a header
 */
function essence(value: string | null): string | undefined {
  return value?.split(";")[0]?.trim().toLowerCase();
}

/**
 * Request body bytes within the declared request body limit, read after the caller has rejected a longer declared Content-Length
 * @param parts - Provider collaborators
 * @param request - Host request
 * @param context - Host cancellation and deadline
 * @param maxBytes - Largest accepted body in bytes, absent when only the host bounds it
 * @returns Complete body, or the maxBytes rejection of a body the reader returned longer than the limit, or the typed inbound failure
 */
async function bodyWithin<Env>(parts: ProviderParts<Env>, request: Request, context: C.CallContext, maxBytes: number | undefined): Promise<Result<Uint8Array, InvalidInput | C.CommunicationFailure>> {
  if (maxBytes === undefined) return await parts.readBody(request, context);
  const received = await parts.readBody(request, context, maxBytes);
  return received.isOk() && received.value.length > maxBytes ? invalidInput([{ path: "", rule: "maxBytes" }]) : received;
}

/**
 * Request body bytes after media type verification
 * @param parts - Provider collaborators
 * @param request - Host request
 * @param context - Host cancellation and deadline
 * @param mediaType - Declared request media type
 * @param maxBytes - Largest accepted body in bytes, absent when only the host bounds it
 * @returns Complete body or the typed inbound failure
 */
async function requestBytes<Env>(parts: ProviderParts<Env>, request: Request, context: C.CallContext, mediaType: string, maxBytes: number | undefined): Promise<Result<Uint8Array, InvalidInput | C.CommunicationFailure>> {
  if (essence(request.headers.get("content-type")) !== mediaType) return invalidInput([{ path: "", rule: "format" }]);
  return await bodyWithin(parts, request, context, maxBytes);
}

/**
 * RFC 6901 location of a body member
 * @param member - Unescaped member name
 * @returns Pointer to the member of the body object
 */
function memberPointer(member: string): string {
  return "/" + member.replace(/~/g, "~0").replace(/\//g, "~1");
}

/**
 * Body members that duplicate a parameter placed in the path, query or header
 * @param parameters - Wire parameter object assembled from the body
 * @param members - Wire member names of the placed parameters
 * @returns Unknown-member diagnostics of the dropped members; the placed value is never overwritten
 */
function dropPlacedMembers(parameters: Record<string, unknown>, members: readonly string[]): readonly C.Diagnostic[] {
  const dropped: C.Diagnostic[] = [];
  for (const member of members) {
    if (!Object.hasOwn(parameters, member)) continue;
    delete parameters[member];
    dropped.push(Object.freeze({ path: "", key: member }));
  }
  return dropped;
}

/**
 * Percent-decoded path segment
 * @param raw - Encoded segment
 * @returns Decoded text or absence for malformed escapes
 * @throws {@link Error} Failure that is not a malformed escape
 */
function percentDecoded(raw: string): string | undefined {
  const decoded = Result.wrap<string, unknown>(() => decodeURIComponent(raw)).mapErr((cause) => {
    if (cause instanceof URIError) return cause;
    throw cause;
  });
  return decoded.isOk() ? decoded.value : undefined;
}

/**
 * Placement of a received parameter value into the wire parameter object
 * @param parameters - Wire parameter object under construction
 * @param member - Wire member name of the input parameter
 * @param raw - Received text, absent when the request omits the parameter
 * @param placement - How the value is read
 * @returns Violations of a malformed value, absent when the value is placed or omitted
 */
function placeParameter(parameters: Record<string, unknown>, member: string, raw: string | null | undefined, placement: Placement): readonly C.Violation[] | undefined {
  if (raw === null || raw === undefined) return undefined;
  const text = placement.encoded ? percentDecoded(raw) : raw;
  if (text === undefined) return [{ path: memberPointer(member), rule: "format" }];
  if (placement.text) {
    parameters[member] = text;
    return undefined;
  }
  const parsed = C.parseJson(text);
  if (parsed.isErr()) return memberViolations(member, parsed.error);
  parameters[member] = parsed.value;
  return undefined;
}

/**
 * Violations of JSON text read for one member, positioned below the member except the nesting limit, which belongs to the request root
 * @param member - Wire member name
 * @param violations - Violations of the member's own JSON text
 * @returns Violations positioned in the request
 */
function memberViolations(member: string, violations: readonly C.Violation[]): readonly C.Violation[] {
  return violations.map((violation) => violation.rule === "maxDepth" ? violation : { path: memberPointer(member) + violation.path, rule: violation.rule });
}
`;

/** Streamed file responses, emitted when an HTTP result is a StreamedFile */
export const providerFileSource = String.raw`/** One media type without parameters or wildcard */
const mediaToken = /^[!#$%&'+.^_|~0-9a-z-]+\/[!#$%&'+.^_|~0-9a-z-]+$/;

/**
 * Media type within a declared media range
 * @param mediaType - Normalized media-type essence
 * @param range - Normalized declared range: an exact type, a type with any subtype, or any type
 * @returns Whether the essence is one type and subtype the range covers
 */
function mediaWithin(mediaType: string | undefined, range: string): boolean {
  if (mediaType === undefined || !mediaToken.test(mediaType)) return false;
  if (range === "*/*") return true;
  return range.endsWith("/*") ? mediaType.startsWith(range.slice(0, -1)) : mediaType === range;
}

/**
 * Attachment disposition that carries a filename
 * @param filename - Attachment filename
 * @returns Disposition with filename* in UTF-8, after a quoted filename when the name is printable ASCII without a quote or backslash
 * @throws URIError A filename with a lone surrogate
 */
function attachment(filename: string): string {
  const plain = /^[\x20-\x7e]*$/.test(filename) && !/["\\]/.test(filename);
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return (plain ? 'attachment; filename="' + filename + '"; ' : "attachment; ") + "filename*=UTF-8''" + encoded;
}

/**
 * Content-Type and Content-Disposition of a handler file
 * @param headers - Response headers to complete
 * @param file - Handler file
 * @param range - Declared media range
 * @returns Whether the media type lies within the range and both values are sendable header values
 */
function fileHeaders(headers: Headers, file: C.StreamedFile, range: string): boolean {
  if (!mediaWithin(essence(file.contentType), range)) return false;
  try {
    headers.set("content-type", file.contentType);
    if (file.filename !== undefined) headers.set("content-disposition", attachment(file.filename));
    return true;
  } catch {
    return false;
  }
}

/**
 * Response that streams a handler file as its whole body
 * @param file - Handler file whose contents pass to the response unread
 * @param status - Declared status
 * @param range - Declared media range
 * @param headers - Declared selector headers
 * @returns Response with the file's Content-Type and attachment filename
 * @throws {@link C.ContractDefect} A media type outside the declared range or headers that cannot be sent
 */
function fileResponse(file: C.StreamedFile, status: number, range: string, headers: Readonly<Record<string, string>>): Response {
  const all = new Headers(headers);
  if (fileHeaders(all, file, range)) return new Response(file.contents, { status, headers: all });
  file.contents.cancel().catch(() => undefined);
  throw new C.ContractDefect("Streamed file headers outside the contract");
}
`;
