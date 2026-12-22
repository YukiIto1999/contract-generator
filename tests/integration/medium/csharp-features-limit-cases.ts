import type { Scenario } from "./csharp-features-provider-cases.js";
import { encode, json, octet, plain, route } from "./csharp-features-requests.js";

/** Provider requests at and past the 4-byte request body limit of the upload operation
 * @param upload - Upload request with the given fields
 * @returns Scenarios for the request body limit
 */
export function bodyLimitScenarios(
  upload: (extra: Record<string, unknown>) => Record<string, unknown>,
): readonly Scenario[] {
  return [
    [
      "a byte body of exactly the declared request body limit is accepted",
      upload({ ...octet, body: Buffer.from([1, 2, 3, 4]).toString("base64") }),
      { exit: "responded", status: 200, handlerSaw: { bytes: "AQIDBA==" } },
    ],
    [
      "a byte body one byte past the declared request body limit is rejected",
      upload({
        ...octet,
        body: Buffer.from([1, 2, 3, 4, 5]).toString("base64"),
      }),
      { exit: "input", violations: [{ path: "", rule: "maxBytes" }] },
    ],
    [
      "a byte body of unknown length is read only until it passes the declared request body limit",
      upload({ ...octet, trickle: 65536 }),
      {
        exit: "input",
        violations: [{ path: "", rule: "maxBytes" }],
        produced: 5,
      },
    ],
  ];
}

/** Provider requests that the JSON depth limit of 100 must refuse or admit
 * @returns Scenarios for the route and download operations
 */
export function depthScenarios(): readonly Scenario[] {
  return [
    [
      "a body nested past the declared depth limit is rejected before it is read",
      route("/route/a", {
        ...json,
        body: encode(`{"value":"v","extra":${"[".repeat(100)}${"]".repeat(100)}}`),
      }),
      { exit: "input", violations: [{ path: "", rule: "maxDepth" }] },
    ],
    [
      "a numeric query parameter nested past the declared depth limit is rejected at the root",
      plain(
        "GET",
        `/download/n?size=${encodeURIComponent(`${"[".repeat(101)}${"]".repeat(101)}`)}`,
      ),
      { exit: "input", violations: [{ path: "", rule: "maxDepth" }] },
    ],
    [
      "brackets inside a string do not count toward the depth limit",
      route("/route/a", {
        ...json,
        body: encode(`{"value":"${"[{".repeat(40)}"}`),
      }),
      {
        exit: "responded",
        handlerSaw: {
          pathId: "a",
          token: "t",
          search: "default",
          input: "[{".repeat(40),
        },
      },
    ],
  ];
}
