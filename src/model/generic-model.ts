import type { Declaration } from "./contract-model.js";

/** Field type inside a generic shape, written over the shape's parameters */
export type GenericUse =
  | { readonly kind: "parameter"; readonly index: number }
  | { readonly kind: "declaration"; readonly id: string }
  | { readonly kind: "array"; readonly element: GenericUse }
  | { readonly kind: "nullable"; readonly value: GenericUse };

/** Field of a generic shape with presence independent of nullability */
export interface GenericField {
  /** Canonical field name before language escaping */
  readonly name: string;
  /** Human-facing field contract */
  readonly description: string;
  /** Field value written over the shape's parameters */
  readonly type: GenericUse;
  /** Permission to omit the field */
  readonly optional: boolean;
}

/** Object template published as a structural supertype of every instance declaration */
export interface GenericShape extends Declaration {
  /** Template parameter names in declaration order */
  readonly parameters: readonly string[];
  /** Stable canonical field order */
  readonly fields: readonly GenericField[];
}
