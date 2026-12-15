/** Streamed file results, emitted when an HTTP result is a StreamedFile */
export const clientFileSource = String.raw`/** One media type without parameters or wildcard */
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

/** One Content-Disposition parameter: name, then a quoted or a token value */
const dispositionParameter = /;\s*([!#$&+\-.^_|~0-9A-Za-z]+\*?)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;"]+))/g;

/**
 * Attachment filename of a Content-Disposition value
 * @param value - Content-Disposition header value
 * @returns The filename* value in UTF-8, else the filename, else absent
 */
function attachmentName(value: string | null): string | undefined {
  if (value === null) return undefined;
  let plain: string | undefined;
  for (const match of value.matchAll(dispositionParameter)) {
    const key = match[1]!.toLowerCase();
    const text = match[2] === undefined ? match[3]! : match[2].replace(/\\(.)/g, "$1");
    if (key === "filename*") {
      const extended = /^utf-8'[^']*'(.*)$/i.exec(text);
      if (extended === null) continue;
      try {
        return decodeURIComponent(extended[1]!);
      } catch {
        continue;
      }
    }
    if (key === "filename") plain = text;
  }
  return plain;
}

/**
 * File of a selected streamed result whose body the caller reads
 * @param response - Selected response with an unread body
 * @returns Content-Type, attachment filename and the body stream
 */
function streamedFile(response: Response): C.StreamedFile {
  const filename = attachmentName(response.headers.get("content-disposition"));
  const contents = response.body ?? new ReadableStream<Uint8Array>({ start: (controller) => controller.close() });
  return Object.freeze({ contentType: response.headers.get("content-type")!, ...(filename === undefined ? {} : { filename }), contents });
}
`;
