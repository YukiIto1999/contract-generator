import { AsyncResult, Ok } from "ts-results-es";

/** Host request body reader in the shape the generated provider receives */
export type BodyReader = (
  request: Request,
  context: unknown,
  maxBytes?: number,
) => AsyncResult<Uint8Array, unknown>;

/**
 * Host reader that keeps the RequestBodyReader contract: it reads chunk by chunk and, given a limit, stops as soon as it holds more than the limit and returns what it holds
 * @param limits - Receives the limit of every call in call order
 * @returns Reader to hand to the generated provider
 */
export function incrementalReader(limits: (number | undefined)[] = []): BodyReader {
  return (request, _context, maxBytes) => {
    limits.push(maxBytes);
    return new AsyncResult(readUpTo(request.body, maxBytes).then((bytes) => Ok(bytes)));
  };
}

/**
 * Body bytes up to the first chunk that passes the limit
 * @param body - Request body stream, null without a body
 * @param maxBytes - Limit past which reading stops, absent to read to the end
 * @returns Bytes read, longer than the limit exactly when the body passes it
 */
async function readUpTo(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number | undefined,
): Promise<Uint8Array> {
  if (body === null) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (maxBytes === undefined || total <= maxBytes) {
    const next = await reader.read();
    if (next.done) return new Uint8Array(Buffer.concat(chunks));
    chunks.push(next.value);
    total += next.value.length;
  }
  await reader.cancel();
  return new Uint8Array(Buffer.concat(chunks));
}
