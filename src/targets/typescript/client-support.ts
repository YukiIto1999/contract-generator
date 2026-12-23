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
  /** Recorder of the unknown members that an accepted payload carried and the client ignored */
  readonly onUnknownMembers?: UnknownMembersRecorder;
}

/** Injected IPC mechanism of an IPC client */
export interface IpcClientOptions {
  /** Injected command exchange */
  readonly transport: IpcTransport;
  /** Recorder of the unknown members that an accepted payload carried and the client ignored */
  readonly onUnknownMembers?: UnknownMembersRecorder;
}

/**
 * Host record of ignored unknown members, called only when an accepted payload carried at least one
 * @param operation - Contract operation whose result carried the members
 * @param diagnostics - Locations and names of the ignored members, without their values
 */
export type UnknownMembersRecorder = (operation: string, diagnostics: readonly C.Diagnostic[]) => void;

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

/** Record of the unknown members an accepted payload carried */
type Observe = (diagnostics: readonly C.Diagnostic[]) => void;

/**
 * Payload acceptance of a selected result
 * @typeParam T - Payload type
 * @param codec - Outcome payload codec
 * @param body - Wire body of the selected result
 * @param binding - Binding interpretation
 * @param mismatch - Contract mismatch classification
 * @param observe - Record of the unknown members the accepted payload carried
 * @returns Accepted payload or the classified mismatch
 */
function payload<T>(codec: C.Codec<T>, body: unknown, binding: C.WireBinding, mismatch: Mismatch, observe: Observe): Result<T, C.CommunicationFailure> {
  const decoded = codec.fromWire(body, binding);
  if (decoded.isErr()) return mismatch(decoded.error.violations);
  if (decoded.value.diagnostics.length !== 0) observe(decoded.value.diagnostics);
  return Ok(decoded.value.value);
}

/**
 * Observation of one operation's payloads through the host recorder
 * @param recorder - Host recorder, absent when the host does not record
 * @param operation - Contract operation name
 * @returns Record of the unknown members of that operation's accepted payloads
 */
function observer(recorder: UnknownMembersRecorder | undefined, operation: string): Observe {
  return (diagnostics) => recorder?.(operation, diagnostics);
}
`;

/** Refusal of write-backs after a source result carried members this client does not know */
export const writeBackSource = String.raw`/** Write-back that the client did not send because a result it is rebuilt from carried members this client does not know and would drop */
export interface WriteBackRefusal {
  /** Failure classification */
  readonly kind: "writeBackRefused";
  /** Read operations whose results carried the unknown members */
  readonly sources: readonly string[];
}

/**
 * Recorder that remembers the operations that received unknown members, then passes each record on to the host recorder
 * @param options - Host options, left untouched and read for their recorder at each record
 * @param observed - Operations that received unknown members during this client's life
 * @returns Recorder of this client's accepted payloads
 */
function remembering(options: { readonly onUnknownMembers?: UnknownMembersRecorder }, observed: Set<string>): UnknownMembersRecorder {
  return (operation, diagnostics) => {
    observed.add(operation);
    const recorder = options.onUnknownMembers;
    recorder?.(operation, diagnostics);
  };
}

/**
 * Write-back exchange unless one of its sources received unknown members
 * @param observed - Operations that received unknown members
 * @param sources - Read operations the write-back is rebuilt from
 * @param signal - Host cancellation, observed before the refusal as every other call observes it before its exchange
 * @param send - Exchange of the write-back
 * @returns Exchange result, or the refusal without sending
 * @throws The reason of a host signal aborted before the call
 */
async function unlessAhead<T, E>(observed: ReadonlySet<string>, sources: readonly string[], signal: AbortSignal, send: () => Promise<Result<T, E>>): Promise<Result<T, E | WriteBackRefusal>> {
  signal.throwIfAborted();
  const ahead = sources.filter((source) => observed.has(source));
  return ahead.length === 0 ? send() : Err<WriteBackRefusal>({ kind: "writeBackRefused", sources: ahead });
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
  const envelope = C.parseIpcEnvelopeJson(text).andThen(C.jsonObject);
  if (envelope.isErr()) throw new C.ContractDefect("Invalid IPC response", envelope.error);
  return envelope.value;
}
`;
