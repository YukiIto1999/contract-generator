import type { Constant, Origin, TypeUse } from "./contract-model.js";

/** Named value of a published object type declared by a `@constant` model */
export interface ContractConstant {
  /** Stable identity of the `@constant` model */
  readonly id: string;
  /** Portable PascalCase constant name unique within the contract */
  readonly name: string;
  /** Human-facing contract documentation from the source declaration */
  readonly description: string;
  /** Original declaration location */
  readonly origin: Origin;
  /** Use of the base model, which types the value */
  readonly type: TypeUse;
  /** Value in normalized constant form, accepted by the type */
  readonly value: Constant;
}
