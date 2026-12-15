import type { Scenario } from "./csharp-features-provider-cases.js";

/** Hand-written provider GET request
 * @param target - Request target
 * @returns Driver request
 */
function get(target: string): Record<string, unknown> {
  return { operation: "provider", method: "GET", target };
}

/** Observation of a handler that recorded its operation name
 * @param operation - Operation whose handler ran
 * @returns Expected observation
 */
function saw(operation: string): Record<string, unknown> {
  return { exit: "responded", status: 200, handlerSaw: { operation } };
}

/** Requests to routes that share a shape and are told apart by placeholder value domains
 * @returns Scenarios for the fetchRun, summary and scopeView operations
 */
export function precedenceScenarios(): readonly Scenario[] {
  return [
    [
      "a literal route wins over a placeholder sharing its shape",
      get("/runs/summary"),
      saw("summary"),
    ],
    [
      "a UUID reaches the placeholder route",
      get("/runs/2f1c4a5e-0b7d-4c1e-9a3f-6d8e2b1c0a9f"),
      saw("fetchRun"),
    ],
    [
      "another word reaches the placeholder route and fails its UUID format",
      get("/runs/other"),
      { exit: "input", violations: [{ path: "/id", rule: "format" }] },
    ],
    ["a pattern placeholder takes a matching first segment", get("/ABC/view"), saw("scopeView")],
    [
      "a first segment outside the pattern fails it",
      get("/abc/view"),
      { exit: "input", violations: [{ path: "/scope", rule: "format" }] },
    ],
  ];
}
