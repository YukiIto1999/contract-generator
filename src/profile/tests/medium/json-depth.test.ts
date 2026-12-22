import { expect, test } from "vite-plus/test";
import { codesFrom, modelFrom } from "./profile-source.fixture.js";

/** HTTP operation of the namespace Outer.Public whose input nests a branch, a leaf and an array of tags
 * @param declarations - Further declarations of the namespace
 * @param parameters - Operation parameter list
 * @returns Complete contract source
 */
function shapeSource(declarations: string, parameters = "branch: Branch"): string {
  return `namespace Outer.Public;
    model Leaf { tags: string[]; }
    model Branch { leaf: Leaf; }
    @outcomes union Result { ok: void }
    op create(${parameters}): Result;
    @@publish(create, #["http"]);
    @@httpBinding(create, "POST", "/create");
    @@httpResult(create, "ok", 204);
    ${declarations}`;
}

test.each([
  ["nothing declares a limit", "", undefined, 64],
  [
    "types nest deeper than the default limit",
    "",
    `branch: Branch, deep: string${"[]".repeat(70)}`,
    71,
  ],
  [
    "a declaration admits the nesting of the types",
    "@@jsonDepthLimit(Outer.Public, 4);",
    undefined,
    4,
  ],
  ["an enclosing namespace bounds the contract", "@@jsonDepthLimit(Outer, 32);", undefined, 32],
  [
    "the selected namespace wins over an outer one",
    "@@jsonDepthLimit(Outer, 32); @@jsonDepthLimit(Outer.Public, 8);",
    undefined,
    8,
  ],
  [
    "a recursive type is bounded by the declaration",
    "model Node { next?: Node; } @@jsonDepthLimit(Outer.Public, 64);",
    "branch: Branch, node: Node",
    64,
  ],
])("the JSON depth limit when %s (G28)", async (_name, declarations, parameters, expected) => {
  const model = await modelFrom(shapeSource(declarations, parameters), "Outer.Public");
  expect(model.maxJsonDepth).toBe(expected);
});

test.each([
  [
    "a second declaration on one namespace",
    "@@jsonDepthLimit(Outer, 32); @@jsonDepthLimit(Outer, 8);",
    undefined,
    "duplicate-depth-limit",
  ],
  ["a limit that is not positive", "@@jsonDepthLimit(Outer, 0);", undefined, "invalid-depth-limit"],
  [
    "a recursive type without a declaration",
    "model Node { next?: Node; }",
    "branch: Branch, node: Node",
    "missing-depth-limit",
  ],
  [
    "a declaration below the nesting of the types",
    "@@jsonDepthLimit(Outer.Public, 3);",
    undefined,
    "insufficient-depth-limit",
  ],
])("the JSON depth limit rejects %s (G28)", async (_name, declarations, parameters, expected) => {
  expect(await codesFrom(shapeSource(declarations, parameters), "Outer.Public")).toEqual([
    expected,
  ]);
});

test("a declaration below the smallest value of a recursive type is rejected (G28)", async () => {
  expect(
    await codesFrom(
      "namespace Public; model Tree { children: Tree[]; } @@jsonDepthLimit(Public, 1);",
    ),
  ).toEqual(["insufficient-depth-limit"]);
});

test.each([
  ["the smallest value of a recursive type", "model Tree { children: Tree[]; }"],
  [
    "an array that admits no element",
    "model Leaf { value: string; } model Holder { @maxItems(0) items: Leaf[]; }",
  ],
])(
  "a declaration of the nesting that %s reaches is accepted (G28)",
  async (_name, declarations) => {
    const model = await modelFrom(`namespace Public; ${declarations} @@jsonDepthLimit(Public, 2);`);
    expect(model.maxJsonDepth).toBe(2);
  },
);
