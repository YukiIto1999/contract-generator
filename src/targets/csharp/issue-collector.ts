import type { GenerationIssue, Origin } from "../../model/contract-model.js";
import { name, pascal } from "./naming.js";
import { reservedNames } from "./reserved-names.js";

/** Mixed-enumeration case identifiers that nest inside the generated hierarchy */
export const mixedCaseNames: readonly string[] = ["Text", "Number", "Flag", "Null"];

/** Members that a nested case record declares or that its enclosing record synthesizes, which a case of the same name would conflict with */
const caseMembers: readonly string[] = [
  "Value",
  "Create",
  "Complete",
  "Equals",
  "GetHashCode",
  "ToString",
  "PrintMembers",
  "EqualityContract",
  "Deconstruct",
  "GetType",
  "MemberwiseClone",
  "Finalize",
];

/** Source-addressed C# generation failures under construction */
export class Collector {
  /** Accumulated failures in discovery order */
  readonly issues: GenerationIssue[] = [];
  /** Subject that owns each generated top-level spelling */
  private readonly declared = new Map<string, string>();

  /** Failure recording
   * @param origin - Original declaration location
   * @param subject - Contract member whose meaning cannot be retained
   * @param reason - Explanation of the missing meaning
   */
  add(origin: Origin, subject: string, reason: string): void {
    this.issues.push({ code: "unsupported-csharp", target: "csharp", origin, subject, reason });
  }

  /** Top-level declaration spelling check
   * @param identifier - Unescaped declaration name
   * @param origin - Original declaration location
   * @param subject - Owner of the spelling
   */
  declare(identifier: string, origin: Origin, subject: string): void {
    const spelling = name(identifier).slice(1);
    if (reservedNames.has(spelling))
      this.add(
        origin,
        subject,
        `Generated C# declaration ${spelling} conflicts with the generated namespace of the same name; rename the declaration`,
      );
    const previous = this.declared.get(spelling);
    if (previous !== undefined && previous !== subject)
      this.add(origin, subject, `Generated C# declaration ${spelling} collides with ${previous}`);
    this.declared.set(spelling, subject);
  }

  /** Nested case spelling check
   * @param identifier - Unescaped case name
   * @param enclosing - Unescaped name of the enclosing declaration
   * @param origin - Original declaration location
   * @param subject - Owner of the spelling
   * @param remedy - How the author gives the case another identifier
   */
  nested(
    identifier: string,
    enclosing: string,
    origin: Origin,
    subject: string,
    remedy: string,
  ): void {
    const spelling = name(pascal(identifier)).slice(1);
    if ([...caseMembers, name(enclosing).slice(1)].includes(spelling))
      this.add(
        origin,
        subject,
        `Generated C# nested case ${spelling} conflicts with a member of the same name in its record or in ${name(enclosing).slice(1)}; ${remedy}`,
      );
  }
}
