import { expect, test } from "vite-plus/test";
import { ceilingSeconds } from "./ceiling.ts";

/** `tiergate.json` that names each ceiling after the stage of the environment contract */
const declared = JSON.stringify({
  version: 1,
  verify: { seconds: 300, feedbackTargetSeconds: 120 },
  "verify-push": { seconds: 1200 },
});

test("a stage reads its own declared ceiling", () => {
  expect(ceilingSeconds(declared, "verify")).toBe(300);
  expect(ceilingSeconds(declared, "verify-push")).toBe(1200);
});

test.each([
  ["a missing stage", JSON.stringify({ verify: { seconds: 300 } }), "verify-push"],
  ["a missing ceiling", JSON.stringify({ verify: {} }), "verify"],
  [
    "a zero ceiling that would disable the limit",
    JSON.stringify({ verify: { seconds: 0 } }),
    "verify",
  ],
  ["a negative ceiling", JSON.stringify({ verify: { seconds: -1 } }), "verify"],
  ["a text ceiling", JSON.stringify({ verify: { seconds: "300" } }), "verify"],
])("%s is refused", (_name, declaration, stage) => {
  expect(() => ceilingSeconds(declaration, stage)).toThrow("seconds resource ceiling");
});
