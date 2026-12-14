import type { Scenario } from "./csharp-features-provider-cases.js";

/** One multipart/form-data part with the boundary b
 * @param name - Content-Disposition name
 * @param value - Part body
 * @param headers - Further disposition parameters and header lines
 * @returns Delimited part
 */
function part(name: string, value: string, headers = ""): string {
  return `--b\r\nContent-Disposition: form-data; name="${name}"${headers}\r\n\r\n${value}\r\n`;
}

/** Every part of an accepted form without its closing delimiter */
const complete =
  part("title", "T") +
  part("count", "7") +
  part("labels", '["x","y"]', "\r\nContent-Type: application/json") +
  part("cover", "\u0000\u00ff", '; filename="c.png"\r\nContent-Type: image/png') +
  part("pages", "--x", '; filename="p.txt"') +
  part("pages", "q", "");

/** Hand-written provider request to the form operation
 * @param contentType - Request Content-Type
 * @param body - Request body whose characters are bytes
 * @returns Driver request
 */
function form(contentType: string, body: string): Record<string, unknown> {
  return {
    operation: "provider",
    method: "POST",
    target: "/form",
    contentType,
    body: Buffer.from(body, "latin1").toString("base64"),
  };
}

/** Provider requests at and beyond the declared part limits
 * @returns Scenarios for per-part size limits
 */
function limitScenarios(): readonly Scenario[] {
  return [
    [
      "a text part beyond its declared size limit is rejected at its name",
      form(
        "multipart/form-data; boundary=b",
        `${complete.replace(part("title", "T"), part("title", "x".repeat(17)))}--b--\r\n`,
      ),
      { exit: "input", violations: [{ path: "/title", rule: "maxBytes" }] },
    ],
    [
      "a repeated file part beyond its per-file limit is rejected at its index",
      form(
        "multipart/form-data; boundary=b",
        `${complete.replace(part("pages", "q", ""), part("pages", "12345", ""))}--b--\r\n`,
      ),
      { exit: "input", violations: [{ path: "/pages/1", rule: "maxBytes" }] },
    ],
    [
      "parts at exactly their limits are accepted",
      form(
        "multipart/form-data; boundary=b",
        `${complete.replace(part("title", "T"), part("title", "x".repeat(16))).replace(part("pages", "q", ""), part("pages", "1234", ""))}--b--\r\n`,
      ),
      { exit: "responded", status: 200 },
    ],
  ];
}

/** Provider requests of the multipart form operation
 * @returns Scenarios for multipart/form-data reading
 */
export function formScenarios(): readonly Scenario[] {
  return [
    [
      "a browser form carries text, JSON and file parts",
      form("multipart/form-data; boundary=b", `${complete}--b--\r\n`),
      {
        exit: "responded",
        status: 200,
        handlerSaw: {
          title: "T",
          count: 7,
          labels: ["x", "y"],
          cover: { contentType: "image/png", filename: "c.png", contents: "AP8=" },
          pages: [
            { contentType: "text/plain", filename: "p.txt", contents: "LS14" },
            { contentType: "text/plain", contents: "cQ==" },
          ],
        },
      },
    ],
    [
      "a form without a boundary is malformed",
      form("multipart/form-data", `${complete}--b--\r\n`),
      { exit: "input", violations: [{ path: "", rule: "format" }] },
    ],
    [
      "a duplicated single part is malformed at its name",
      form("multipart/form-data; boundary=b", `${part("title", "U")}${complete}--b--\r\n`),
      { exit: "input", violations: [{ path: "/title", rule: "format" }] },
    ],
    [
      "a form body under a JSON media type is rejected",
      form("application/json", "{}"),
      { exit: "input", violations: [{ path: "", rule: "type" }] },
    ],
    ...limitScenarios(),
  ];
}
