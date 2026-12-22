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
