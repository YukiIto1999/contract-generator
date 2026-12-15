import type { ContractType, ObjectType, ScalarType } from "../../model/contract-model.js";
import type { GenericShape, GenericUse } from "../../model/generic-model.js";
import { literalType } from "./contract-literals.js";
import { preservesUnix, referenceType, type ContractContext } from "./contract-context.js";
import { docText, indent, lines, quote, tsdoc } from "./source-text.js";

/**
 * Representation of a scalar independent of its nominal role
 * @param type - Scalar declaration
 * @returns Type expression
 */
function representationType(type: ScalarType): string {
  const branded = (name: string): string =>
    `string & { readonly [representation]: ${quote(name)} }`;
  switch (type.scalar) {
    case "string":
      return "string";
    case "boolean":
      return "boolean";
    case "int32":
    case "float32":
    case "float64":
      return type.preserveLexical ? branded(type.scalar) : "number";
    case "int64":
    case "uint64":
      return type.preserveLexical ? branded("integer") : "bigint";
    case "integer":
      return branded("integer");
    case "decimal":
      return branded("decimal");
    case "bytes":
      return "ByteSequence";
    case "offsetDateTime":
    case "utcDateTime":
    case "plainDate":
    case "plainTime":
    case "duration":
      return branded(type.scalar);
  }
}

/**
 * Object shape with documented readonly members
 * @param context - Generation state
 * @param type - Object declaration
 * @returns Object type expression carrying the declaration identity
 */
function objectShape(context: ContractContext, type: ObjectType): string {
  const members = type.fields.map((field) =>
    lines(
      `/** ${docText(field.description, "Contract field value")} */`,
      `readonly ${quote(field.name)}${field.optional ? "?" : ""}: ${referenceType(context, field.type)};`,
    ),
  );
  return lines("{", indent(lines(members, `readonly [declaration]: ${quote(type.id)};`)), "}");
}

/**
 * Right-hand side of a public type declaration
 * @param context - Generation state
 * @param type - Declaration
 * @returns Type expression
 */
function shapeOf(context: ContractContext, type: ContractType): string {
  switch (type.kind) {
    case "scalar":
      return `${representationType(type)}${type.role === null ? "" : ` & { readonly [role]: ${quote(type.role)} }`}`;
    case "object":
      return objectShape(context, type);
    case "array":
      return `ReadonlyArray<${referenceType(context, type.element)}> & { readonly [declaration]: ${quote(type.id)} }`;
    case "union":
      return (
        type.variants.map((variant) => `(${referenceType(context, variant.type)})`).join(" | ") ||
        "never"
      );
    case "literal":
      return literalType(type.value);
    case "enum":
      return type.members.map((member) => literalType(member.value)).join(" | ") || "never";
  }
}

/**
 * Documented public type declaration
 * @param context - Generation state
 * @param type - Declaration
 * @returns Exported type alias
 */
export function declarationSource(context: ContractContext, type: ContractType): string {
  const preserved = type.kind === "scalar" && preservesUnix(context, type);
  const remarks =
    "Preserved RFC3339 source spelling or exact Unix seconds token according to the accepted binding";
  const summary = docText(type.description, "Immutable public contract value");
  const doc = tsdoc(summary, preserved ? { remarks } : {});
  return lines(doc, `export type ${type.name} = ${shapeOf(context, type)};`);
}

/**
 * Type expression of a generic shape field
 * @param context - Generation state
 * @param shape - Generic shape owning the parameters
 * @param use - Field value written over the parameters
 * @returns Type expression accepting the field of every instance
 */
function genericType(context: ContractContext, shape: GenericShape, use: GenericUse): string {
  switch (use.kind) {
    case "parameter":
      return shape.parameters[use.index]!;
    case "declaration":
      return context.byId.get(use.id)!.name;
    case "array":
      return `ReadonlyArray<${genericType(context, shape, use.element)}>`;
    case "nullable":
      return `${genericType(context, shape, use.value)} | null`;
  }
}

/**
 * Documented generic type that every instance of a template is assignable to
 * @param context - Generation state
 * @param shape - Generic shape of a `@generic` template
 * @returns Exported generic type alias without a declaration identity
 */
export function genericSource(context: ContractContext, shape: GenericShape): string {
  const members = shape.fields.map((field) =>
    lines(
      `/** ${docText(field.description, "Contract field value")} */`,
      `readonly ${quote(field.name)}${field.optional ? "?" : ""}: ${genericType(context, shape, field.type)};`,
    ),
  );
  const summary = docText(
    shape.description,
    "Structural supertype of every instance of the template",
  );
  return lines(
    tsdoc(summary),
    `export type ${shape.name}<${shape.parameters.join(", ")}> = {`,
    indent(lines(members)),
    "};",
  );
}
