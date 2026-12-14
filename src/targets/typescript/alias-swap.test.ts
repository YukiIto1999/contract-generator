import { expect, test } from "vite-plus/test";
import { swapAliases } from "./alias-swap.js";

const names: ReadonlySet<string> = new Set(["Violation"]);

test("exchanges the support name and the contract's prefixed name in code of the contract module", () => {
  const source = [
    "export interface Violation { readonly path: string }",
    "export type $Violation = { readonly code: string };",
    "const failure: Violation = { path: '', rule: '' };",
  ].join("\n");
  expect(swapAliases(source, names, undefined)).toBe(
    [
      "export interface $Violation { readonly path: string }",
      "export type Violation = { readonly code: string };",
      "const failure: $Violation = { path: '', rule: '' };",
    ].join("\n"),
  );
});

test("leaves strings, template text and regular expressions alone but swaps template substitutions", () => {
  const source = [
    'const a = "Violation $Violation";',
    "const b = `Violation ${Violation} $Violation`;",
    "const c = /Violation/.test(x) ? 1 : 2 / Violation;",
  ].join("\n");
  expect(swapAliases(source, names, undefined)).toBe(
    [
      'const a = "Violation $Violation";',
      "const b = `Violation ${$Violation} $Violation`;",
      "const c = /Violation/.test(x) ? 1 : 2 / $Violation;",
    ].join("\n"),
  );
});

test("names the contract declaration by its own name in comments", () => {
  expect(
    swapAliases("/** Reads one {@link $Violation} */\n// $Violation\n", names, undefined),
  ).toBe("/** Reads one {@link Violation} */\n// Violation\n");
});

test("keeps property access and aliases a named import of the support name", () => {
  expect(swapAliases('import { Violation } from "x";\nvalue.Violation;\n', names, undefined)).toBe(
    'import { Violation as $Violation } from "x";\nvalue.Violation;\n',
  );
});

test("swaps only names reached through the contract-module qualifier in a dependent module", () => {
  expect(
    swapAliases("let a: C.$Violation; let b: Violation; let d: D.$Violation;", names, "C"),
  ).toBe("let a: C.Violation; let b: Violation; let d: D.$Violation;");
});

test("returns the source unchanged without a collision", () => {
  const source = "export type $Violation = {};";
  expect(swapAliases(source, new Set(), undefined)).toBe(source);
});
