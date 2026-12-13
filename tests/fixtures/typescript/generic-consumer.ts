import assert from "node:assert/strict";
import { runChecks, type Check } from "./check.js";
import {
  ItemId,
  ItemPage,
  type Item,
  type Other,
  type OtherId,
  type OtherPage,
  type Page,
} from "./contract.js";

/**
 * Items of every page of one listing, written once over the generic page shape
 * @param pages - Pages of any one listing
 * @returns Items in page order
 */
function collect<T>(pages: readonly Page<T>[]): readonly T[] {
  return pages.flatMap((page) => page.items);
}

/**
 * Compile-time proof that each named page is its generic shape and stays apart from the others
 * @param items - Page of items
 * @param others - Page of other resources
 * @param other - Identity of another resource
 * @returns The item page read through the generic shape
 */
export function shapeProof(items: ItemPage, others: OtherPage, other: OtherId): Page<Item> {
  const asOthers: Page<Other> = others;
  // @ts-expect-error A page of one item type is not a page of another
  const crossed: Page<Item> = others;
  // @ts-expect-error Distinct identities with the same representation stay incompatible
  const wrongId: ItemId = other;
  // @ts-expect-error The generic shape is read-only like its instances
  asOthers.nextCursor = null;
  void crossed;
  void wrongId;
  return items;
}

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";

const checks: readonly Check[] = [
  [
    "named-page-codec-decodes-pages-that-the-generic-shape-reads",
    () => {
      const pages = [
        `{"items":[{"id":"${first}"}],"nextCursor":"next"}`,
        `{"items":[{"id":"${second}"}],"nextCursor":null}`,
      ].map((text) => {
        const decoded = ItemPage.decode(text);
        assert.ok(decoded.isOk(), "a page of the contract shape is accepted");
        return decoded.value.value;
      });
      assert.deepEqual(
        collect(pages).map((item) => item.id),
        [first, second],
      );
      assert.equal(pages[0]?.nextCursor, "next");
    },
  ],
  [
    "named-page-codec-rejects-an-item-outside-the-contract",
    () => {
      assert.ok(ItemPage.decode('{"items":[{"id":"not-a-uuid"}],"nextCursor":null}').isErr());
      assert.ok(ItemPage.decode(`{"items":[{"id":"${first}"}],"nextCursor":""}`).isErr());
    },
  ],
  [
    "branded-identity-is-built-only-through-its-validating-factory",
    () => {
      assert.ok(ItemId.create("not-a-uuid").isErr());
      const created = ItemId.create(first);
      assert.ok(created.isOk());
      const id: ItemId = created.value.value;
      assert.equal(id, first);
    },
  ],
];

await runChecks(checks, (line) => process.stdout.write(line + "\n"));
