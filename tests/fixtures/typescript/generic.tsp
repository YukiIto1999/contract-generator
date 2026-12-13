import "../../../lib/main.tsp";
using ContractGenerator;
namespace Generic;

/** Identity of an item */
@distinct
@format("uuid")
scalar ItemId extends string;

/** Identity of another resource with the same representation */
@distinct
@format("uuid")
scalar OtherId extends string;

/** Opaque continuation of a listing */
@minLength(1)
scalar Cursor extends string;

/** One page of a listing */
@generic
@friendlyName("{name}Page", T)
model Page<T> {
  /** Items of the page in listing order */
  items: T[];

  /** Continuation, absent on the last page */
  nextCursor: Cursor | null;
}

model Item {
  id: ItemId;
}

model Other {
  id: OtherId;
}

/** Pages of both listings */
model Listings {
  items: Page<Item>;
  others: Page<Other>;
}
