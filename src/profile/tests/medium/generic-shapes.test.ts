import { expect, test } from "vite-plus/test";
import { codesFrom, modelFrom } from "./profile-source.fixture.js";

/** Paged listing whose envelope template is named per instance and published as a generic shape */
const pagedSource = `namespace Public;
  @distinct scalar ItemId extends string;
  @minLength(1) scalar Cursor extends string;
  /** Page of a listing */
  @generic
  @friendlyName("{name}Page", T)
  model Page<T> {
    /** Items of the page */
    items: T[];
    nextCursor: Cursor | null;
    total?: int32;
  }
  model Item { id: ItemId; }
  model Other { id: ItemId; }
  model Both { items: Page<Item>; others: Page<Other>; }`;

test("@friendlyName names every template instance and its anonymous members", async () => {
  const model = await modelFrom(pagedSource);
  const names = new Map(model.types.map((type) => [type.id, type.name]));
  expect(names.get("Public.Page<Public.Item>")).toBe("ItemPage");
  expect(names.get("Public.Page<Public.Other>")).toBe("OtherPage");
  expect(names.get("Public.Page<Public.Item>$items$value")).toBe("ItemPageItems");
});

test("@generic publishes the template fields over its parameters", async () => {
  const model = await modelFrom(pagedSource);
  expect(model.generics?.map(({ origin: _origin, ...shape }) => shape)).toEqual([
    {
      id: "Public.Page",
      name: "Page",
      description: "Page of a listing",
      exported: true,
      parameters: ["T"],
      fields: [
        {
          name: "items",
          description: "Items of the page",
          type: { kind: "array", element: { kind: "parameter", index: 0 } },
          optional: false,
        },
        {
          name: "nextCursor",
          description: "",
          type: { kind: "nullable", value: { kind: "declaration", id: "Public.Cursor" } },
          optional: false,
        },
        {
          name: "total",
          description: "",
          type: { kind: "declaration", id: "int32" },
          optional: true,
        },
      ],
    },
  ]);
});

test("@doc written on a @generic template documents the generic shape", async () => {
  const model = await modelFrom(`namespace Public;
    @doc("Page of a listing")
    @generic
    model Page<T> {
      @doc("Items of the page")
      items: T[];
    }
    model Holder { page: Page<string>; }`);
  const shape = model.generics?.[0];
  expect(shape?.description).toBe("Page of a listing");
  expect(shape?.fields[0]?.description).toBe("Items of the page");
});

test("a template without @generic adds no generic shape", async () => {
  const model = await modelFrom(`namespace Public;
    model Box<T> { value: T; }
    model Holder { box: Box<string>; }`);
  expect(model.generics).toBeUndefined();
});

test("a model declared with is over a @generic template is not itself marked", async () => {
  const model = await modelFrom(`namespace Public;
    @generic model Box<T> { value: T; }
    model StringBox is Box<string>;`);
  expect(model.generics?.map((shape) => shape.id)).toEqual(["Public.Box"]);
});

test("@generic on a model without template parameters is rejected", async () => {
  expect(
    await codesFrom(`namespace Public;
      @generic model Plain { value: string; }`),
  ).toEqual(["generic-without-parameters"]);
});

test("a field the generic shape cannot express is rejected", async () => {
  expect(
    await codesFrom(`namespace Public;
      @generic model Box<T> { value: { inner: T }; }
      model Holder { box: Box<string>; }`),
  ).toEqual(["unsupported-generic-field"]);
});

test("a template parameter hiding a referenced declaration is rejected", async () => {
  expect(
    await codesFrom(`namespace Public;
      scalar Cursor extends string;
      @generic model Page<Cursor> { items: Cursor[]; next: Public.Cursor; }
      model Holder { page: Page<string>; }`),
  ).toEqual(["generic-parameter-shadowing"]);
});
