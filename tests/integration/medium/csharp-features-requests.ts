/** Base64 of UTF-8 text
 * @param text - Request body text
 * @returns Base64 bytes
 */
export function encode(text: string): string {
  return Buffer.from(text).toString("base64");
}

/** JSON request media type of a hand-written provider request */
export const json = { contentType: "application/json" };
/** Binary request media type of a hand-written provider request */
export const octet = { contentType: "application/octet-stream" };

/** Hand-written provider request that routes to the route operation
 * @param target - Request target
 * @param extra - Further request fields
 * @returns Driver request
 */
export function route(
  target: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    operation: "provider",
    method: "POST",
    target,
    headers: { "X-Token": ["t"] },
    ...extra,
  };
}

/** Hand-written provider request with a method and target only
 * @param method - HTTP method
 * @param target - Request target
 * @param extra - Further request fields
 * @returns Driver request
 */
export function plain(
  method: string,
  target: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { operation: "provider", method, target, ...extra };
}
