import { doc } from "./docs.js";
import { lines } from "./naming.js";

/** Declared equality of a closed variant whose payload is a class compared by reference
 * @param record - Escaped variant record identifier
 * @returns Equality members that observe the payload identity and never its contents
 */
export function payloadIdentity(record: string): string {
  return lines(
    doc(
      "Payload identity comparison without traversing its contents",
      [["other", "Variant to compare"]],
      "Whether both variants hold the same payload instance",
    ),
    `public bool Equals(${record}? other) => other is not null && ReferenceEquals(Value, other.Value);`,
    doc("Payload identity hash", [], "Hash code consistent with the payload identity"),
    "public override int GetHashCode() => global::System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(Value);",
  );
}
