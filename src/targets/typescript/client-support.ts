/** Transport contracts and the bundled Fetch transport of the generated client module */
export const transportSource = String.raw`/** Host-supplied HTTP I/O with typed expected failures */
export interface HttpTransport {
  /**
   * HTTP exchange without generated retry, timeout or redirect following
   * @param request - Complete request carrying the host cancellation signal and the manual redirect mode, which the transport MUST honor so that no request leaves the configured origin
   * @param context - Host cancellation and deadline
   * @returns Response headers, a redirect status returned unfollowed, or expected communication failure
   */
  request(request: Request, context: C.CallContext): AsyncResult<Response, C.CommunicationFailure>;
  /**
   * Complete response ownership including truncation failures
   * @param response - Received response
   * @param context - Host cancellation and deadline
   * @returns Complete owned bytes or expected communication failure
   */
  readBody(response: Response, context: C.CallContext): AsyncResult<Uint8Array, C.CommunicationFailure>;
}

/** Host IPC transport preserving exact numeric JSON across process boundaries */
export interface IpcTransport {
  /**
   * Command exchange over the host mechanism
   * @param command - Binding command
   * @param parametersJson - Exact JSON operation parameters
   * @param context - Host cancellation and deadline
   * @returns Complete exact JSON response or expected communication failure
   */
  request(command: string, parametersJson: string, context: C.CallContext): AsyncResult<string, C.CommunicationFailure>;
}

/** Host origin and injected HTTP I/O of an HTTP client */
export interface HttpClientOptions {
  /** Service origin that absolute route templates are relative to */
  readonly baseUrl: string;
  /** Injected HTTP exchange */
  readonly transport: HttpTransport;
}

/** Injected IPC mechanism of an IPC client */
export interface IpcClientOptions {
  /** Injected command exchange */
  readonly transport: IpcTransport;
}

/**
 * Body that the Fetch standard refuses to consume because it was read already or a reader holds its stream
 * @param message - Request about to be sent or response about to be read
 * @returns Whether native I/O rejects the message with a TypeError that reports a defect of its holder and never a network failure
 */
function unusableBody(message: Request | Response): boolean {
  return message.bodyUsed || message.body?.locked === true;
}

/**
 * Error mapper of native Fetch failures
 * Native Fetch settles an abort of the host signal with the exact signal reason and reports a failed exchange as a TypeError, so the reason is the evidence of a cancellation
 * WebKit is the exception: an abort while the response body is read settles the read with its own AbortError instead of the reason, so that error under the aborted signal is the same cancellation
 * The error type alone never makes a cancellation, and the signal state alone never reclassifies a TypeError or another error
 * @param signal - Host cancellation signal of the exchange
 * @param unusable - Whether the message handed to native I/O had an unusable body, which makes its TypeError a defect
 * @param cause - Native I/O rejection
 * @returns Expected communication failure for a TypeError that is neither the reason of the aborted host signal nor the refusal of an unusable body
 * @throws The reason of the aborted host signal for that reason or a platform AbortError under it, and every other defect, unchanged
 */
function toCommunicationFailure(signal: AbortSignal, unusable: boolean, cause: unknown): C.CommunicationFailure {
  const platformAbort = cause instanceof DOMException && cause.name === "AbortError";
  if (signal.aborted && (cause === signal.reason || platformAbort)) throw signal.reason;
  if (cause instanceof TypeError && !unusable) return { kind: "communication", message: "HTTP communication did not complete" };
  throw cause;
}

/**
 * Native I/O of one exchange as an expected result
 * @typeParam T - Value of the I/O
 * @param signal - Host cancellation signal of the exchange
 * @param unusable - Whether the message handed to native I/O had an unusable body
 * @param io - Pending native I/O, created by the caller so that a synchronous throw, which native Fetch never produces, stays a defect
 * @returns Value, or the expected communication failure
 * @throws The cancellation and every defect, unchanged
 */
function settled<T>(signal: AbortSignal, unusable: boolean, io: Promise<T>): Promise<Result<T, C.CommunicationFailure>> {
  return io.then(
    (value) => Ok(value),
    (cause: unknown) => Err<C.CommunicationFailure>(toCommunicationFailure(signal, unusable, cause)),
  );
}

/**
 * Real Fetch integration that forwards the host cancellation signal and adds no timer
 * Redirect following is disabled even for a caller-created request whose default mode is follow
 * The fetcher follows the Fetch standard: an abort settles it with the signal reason and a failed exchange with a TypeError, while a synchronous throw and any other rejection are defects
 * @param fetcher - Host HTTP implementation
 * @returns HTTP transport with complete response reads; cancellation rejects the awaited result with the signal reason, and defects reject it unchanged
 */
export function createFetchTransport(fetcher: typeof fetch): HttpTransport {
  return {
    request: (request, context) =>
      new AsyncResult(
        (async () => {
          const unusable = unusableBody(request);
          return settled<Response>(context.signal, unusable, fetcher(request, { signal: context.signal, redirect: "manual" }));
        })(),
      ),
    readBody: (response, context) =>
      new AsyncResult(
        (async () => {
          const unusable = unusableBody(response);
          return settled<Uint8Array>(context.signal, unusable, response.arrayBuffer().then((buffer) => new Uint8Array(buffer)));
        })(),
      ),
  };
}
`;

export const payloadSource = String.raw`/** Contract mismatch classification of a received response or message */
type Mismatch = (violations: readonly C.Violation[]) => Result<never, C.CommunicationFailure>;

/**
 * Payload acceptance of a selected result
 * @typeParam T - Payload type
 * @param codec - Outcome payload codec
 * @param body - Wire body of the selected result
 * @param binding - Binding interpretation
 * @param mismatch - Contract mismatch classification
 * @returns Accepted payload or the classified mismatch
 */
function payload<T>(codec: C.Codec<T>, body: unknown, binding: C.WireBinding, mismatch: Mismatch): Result<T, C.CommunicationFailure> {
  const decoded = codec.fromWire(body, binding);
  return decoded.isErr() ? mismatch(decoded.error.violations) : Ok(decoded.value.value);
}
`;

/** Helpers used only by operations published over HTTP */
export const httpHelperSource = String.raw`/**
 * Media type without parameters in canonical case
 * @param value - Content-Type header value
 * @returns Case-insensitive essence, absent without a header
 */
function essence(value: string | null): string | undefined {
  return value?.split(";")[0]?.trim().toLowerCase();
}

/**
 * Classification of a response that does not match a declared result
 * @param status - Response status
 * @param violations - Contract rule failures
 * @returns Communication failure for an intermediary status
 * @throws {@link C.ContractDefect} Mismatch of any other response
 */
function httpMismatch(status: number, violations: readonly C.Violation[]): Result<never, C.CommunicationFailure> {
  if (status === 502 || status === 503 || status === 504)
    return Err<C.CommunicationFailure>({ kind: "communication", message: "Intermediary response does not match a declared rejection" });
  throw new C.ContractDefect("HTTP response violates contract", violations);
}

/**
 * Release of an unread response body without observing its failure
 * @param response - Response already classified as a mismatch
 */
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The response is classified; the release outcome carries no further meaning.
  }
}

/**
 * Response body of a result without payload
 * @param bytes - Complete response body
 * @returns The absent payload, or a violation for any body
 */
function absentBody(bytes: Uint8Array): Result<unknown, readonly C.Violation[]> {
  return bytes.length === 0 ? Ok(undefined) : Err([{ path: "", rule: "type" }]);
}

/**
 * Wire text of a parameter value
 * @param wire - Wire representation of the input
 * @param member - Wire member name of the parameter
 * @returns Text or JSON token of the value, absent for an omitted optional parameter
 * @throws {@link C.ContractDefect} Representation without a JSON document
 */
function wireText(wire: Record<string, unknown>, member: string): string | undefined {
  if (!Object.hasOwn(wire, member)) return undefined;
  const encoded = wire[member];
  return typeof encoded === "string" ? encoded : C.stringifyJson(encoded);
}

/**
 * Failure of a request value that has no HTTP wire form
 * @returns Expected communication failure
 */
function noWireForm(): Result<never, C.CommunicationFailure> {
  return Err<C.CommunicationFailure>({ kind: "communication", message: "A request value has no HTTP wire form" });
}

/**
 * Request URL of a route template on the service origin
 * @param baseUrl - Service origin
 * @param template - Absolute route template
 * @param wire - Wire representation of the input
 * @param placements - Placeholder and wire member of every path parameter
 * @returns URL, absent when a path value cannot fill one segment or the URL would leave the origin
 * @throws {@link C.ContractDefect} Representation without a JSON document
 */
function routeUrl(baseUrl: string, template: string, wire: Record<string, unknown>, placements: readonly (readonly [string, string])[]): URL | undefined {
  let path = template;
  for (const [placeholder, member] of placements) {
    const text = wireText(wire, member)!;
    if (text === "" || text === "." || text === "..") return undefined;
    path = path.replace(placeholder, encodeURIComponent(text));
  }
  const origin = new URL(baseUrl);
  const url = new URL(path, origin);
  return url.protocol === origin.protocol && url.host === origin.host ? url : undefined;
}
`;

/** Helpers used only by operations that place a parameter in the query */
export const queryHelperSource = String.raw`/**
 * Placement of a present parameter value into the query parameters, where every text has a wire form
 * @param query - Query parameters of the request URL
 * @param name - Parameter name on the wire
 * @param wire - Wire representation of the input
 * @param member - Wire member name of the parameter
 * @throws {@link C.ContractDefect} Representation without a JSON document
 */
function placeQuery(query: URLSearchParams, name: string, wire: Record<string, unknown>, member: string): void {
  const text = wireText(wire, member);
  if (text !== undefined) query.append(name, text);
}
`;

/** Helpers used only by operations that place a parameter in a header */
export const headerHelperSource = String.raw`/**
 * Header field value that cannot frame another header or request
 * @param text - Parameter text as written, before any Headers normalization
 * @returns Whether the text holds no control character other than horizontal tab
 */
function headerText(text: string): boolean {
  for (const char of text) if ((char < " " && char !== "\t") || char === "\u007f") return false;
  return true;
}

/**
 * Placement of a present parameter value into the request headers
 * @param headers - Request headers
 * @param name - Parameter name on the wire
 * @param wire - Wire representation of the input
 * @param member - Wire member name of the parameter
 * @returns Whether the headers accepted the value, false when it has no header wire form
 * @throws {@link C.ContractDefect} Representation without a JSON document
 */
function placeHeader(headers: Headers, name: string, wire: Record<string, unknown>, member: string): boolean {
  const text = wireText(wire, member);
  if (text === undefined) return true;
  if (!headerText(text)) return false;
  try {
    headers.append(name, text);
    return true;
  } catch (cause) {
    if (cause instanceof TypeError) return false;
    throw cause;
  }
}
`;

/** Helpers used only by operations published over IPC */
export const ipcHelperSource = String.raw`/**
 * Contract mismatch of an IPC response
 * @param violations - Contract rule failures
 * @returns Never returns
 * @throws {@link C.ContractDefect} Every IPC mismatch is a defect
 */
function ipcMismatch(violations: readonly C.Violation[]): never {
  throw new C.ContractDefect("IPC response violates contract", violations);
}

/**
 * IPC response envelope reading
 * @param text - Complete JSON response
 * @returns Envelope members including the result tag and the optional body
 * @throws {@link C.ContractDefect} Response that is not an envelope object
 */
function readIpcEnvelope(text: string): Readonly<Record<string, unknown>> {
  const envelope = C.parseJson(text).andThen(C.jsonObject);
  if (envelope.isErr()) throw new C.ContractDefect("Invalid IPC response", envelope.error);
  return envelope.value;
}
`;
