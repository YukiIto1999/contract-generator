import { expect, test } from "vite-plus/test";
import { codesFrom, issuesFrom, modelFrom } from "./profile-source.fixture.js";

const catalog = `namespace Public;
enum Kind { localLlm: "local_llm", cloudLlm: "cloud_llm" }
enum Family { second: "second_family", first: "first_family" }
model Declaration { family: Family; kinds: Kind[]; @maxItems(2) limits: int32[]; label?: string; }
`;

test("a @constant model is a value of its base model rather than a type", async () => {
  const model = await modelFrom(
    `${catalog}
/** The first family */
@constant model FirstFamily extends Declaration { family: Family.first; kinds: [Kind.cloudLlm, Kind.localLlm]; limits: [1e3, 2]; }
@constant model SecondFamily extends Declaration { family: Family.second; kinds: []; limits: []; label: "Second"; }
`,
  );
  expect(model.types.map((type) => type.name)).not.toContain("FirstFamily");
  expect(model.constants).toEqual([
    {
      id: "Public.FirstFamily",
      name: "FirstFamily",
      description: "The first family",
      origin: expect.objectContaining({ file: "main.tsp", line: 8 }),
      type: expect.objectContaining({ id: "Public.Declaration", nullable: false }),
      value: {
        kind: "object",
        properties: {
          family: { kind: "string", value: "first_family" },
          kinds: {
            kind: "array",
            items: [
              { kind: "string", value: "cloud_llm" },
              { kind: "string", value: "local_llm" },
            ],
          },
          limits: {
            kind: "array",
            items: [
              { kind: "number", text: "1000" },
              { kind: "number", text: "2" },
            ],
          },
        },
      },
    },
    expect.objectContaining({
      name: "SecondFamily",
      value: {
        kind: "object",
        properties: {
          family: { kind: "string", value: "second_family" },
          kinds: { kind: "array", items: [] },
          label: { kind: "string", value: "Second" },
          limits: { kind: "array", items: [] },
        },
      },
    }),
  ]);
});

test("an enumeration lists its members in declaration order", async () => {
  const model = await modelFrom(`${catalog}union Spelled { "b", "a" }`);
  const family = model.types.find((type) => type.name === "Family");
  const spelled = model.types.find((type) => type.name === "Spelled");
  expect(family?.kind === "enum" && family.listed).toEqual(["Second", "First"]);
  expect(spelled?.kind === "enum" && spelled.listed).toEqual(["B", "A"]);
});

test.each([
  ["a value outside its base type", "limits: [1, 2, 3];"],
  ["a missing required member", ""],
  ["a property admitting more than one value", "limits: int32[];"],
])("%s is rejected at the @constant model", async (_name, limits) => {
  const { issues } = await issuesFrom(
    `${catalog}@constant model Broken extends Declaration { family: Family.first; kinds: []; ${limits} }`,
  );
  expect(issues).toEqual([
    expect.objectContaining({
      code: "invalid-constant",
      origin: expect.objectContaining({ file: "main.tsp", line: 7 }),
    }),
  ]);
});

test.each([
  ["without a base model", '@constant model Lone { family: "x"; }'],
  [
    "used as a type",
    "@constant model Used extends Declaration { family: Family.first; kinds: []; limits: []; } model Holder { used: Used; }",
  ],
])("a @constant model %s is rejected", async (_name, declaration) => {
  expect(await codesFrom(`${catalog}${declaration}`)).toContain("invalid-constant");
});
