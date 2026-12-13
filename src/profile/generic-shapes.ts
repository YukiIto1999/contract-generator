import {
  getDoc,
  getSummary,
  getTypeName,
  isArrayModelType,
  isNullType,
  isTemplateDeclaration,
  walkPropertiesInherited,
  type DecoratorApplication,
  type Model,
  type ModelProperty,
  type Type,
  type Union,
} from "@typespec/compiler";
import { SyntaxKind } from "@typespec/compiler/ast";
import type { GenericField, GenericShape, GenericUse } from "../model/generic-model.js";
import { compareText } from "../model/ordering.js";
import { isProfileDecorator } from "./annotations.js";
import type { CompileState } from "./compile-state.js";
import { declareNode, pascalCase, publicName } from "./portable-names.js";

/**
 * Profile `@generic` application written on the declaration itself rather than copied by `is`
 * @param type - Model declaration
 * @returns Whether the declaration asks for a generic shape
 */
function marksGeneric(type: Model): boolean {
  return type.decorators.some(
    (application: DecoratorApplication) =>
      isProfileDecorator(application) &&
      application.definition?.name === "@generic" &&
      (application.node?.kind === SyntaxKind.AugmentDecoratorStatement ||
        application.node?.parent === type.node),
  );
}

/**
 * Generic shape of a marked template, or a failure for a mark outside a template
 * @param state - Normalization state receiving the shape or the failure
 * @param type - Model declaration of the selected namespace
 */
export function visitGenericMark(state: CompileState, type: Model): void {
  if (!marksGeneric(type)) return;
  if (!isTemplateDeclaration(type)) {
    state.issue(
      "generic-without-parameters",
      type,
      "@generic applies only to a model template; a model without template parameters has no generic shape",
    );
    return;
  }
  const shape = genericShape(state, type);
  if (shape) state.generics.push(shape);
}

/**
 * Structural supertype of every instance of a model template
 * @param state - Normalization state owning the referenced declarations
 * @param type - Model template declaration
 * @returns The shape, or nothing after reporting a field the shape cannot express
 */
function genericShape(state: CompileState, type: Model): GenericShape | undefined {
  const parameters =
    type.node?.kind === SyntaxKind.ModelStatement
      ? type.node.templateParameters.map((parameter) => parameter.id.sv)
      : [];
  const id = getTypeName(type).replace(/<.*$/, "");
  const properties = [...walkPropertiesInherited(type)].sort((left, right) =>
    compareText(left.name, right.name),
  );
  const fields: GenericField[] = [];
  let complete = true;
  for (const property of properties) {
    const use = genericUse(state, property.type, parameters);
    if (!use) {
      state.issue(
        "unsupported-generic-field",
        property,
        "A @generic field must be a template parameter, a named declaration, an array of one or a union of one with null",
        `${id}.${property.name}`,
      );
      complete = false;
      continue;
    }
    fields.push({
      name: property.name,
      description: templateDoc(state, property),
      type: use,
      optional: property.optional,
    });
  }
  checkShadowing(state, type, id, parameters, fields);
  if (!complete) return undefined;
  const relative = id.startsWith(`${state.namespaceName}.`)
    ? id.slice(state.namespaceName.length + 1)
    : id;
  const name = pascalCase(relative);
  return {
    ...declareNode(state, type, id, name, true),
    description: templateDoc(state, type),
    parameters,
    fields,
  };
}

/**
 * Documentation of a template declaration or its property, whose decorators the compiler never runs
 * @param state - Normalization state reading the compiler program
 * @param type - Template declaration or one of its properties
 * @returns Explicit documentation, else the text of the doc comments
 */
function templateDoc(state: CompileState, type: Model | ModelProperty): string {
  const explicit =
    getDoc(state.program, type) ?? getSummary(state.program, type) ?? writtenDoc(type);
  if (explicit !== undefined) return explicit;
  return (type.node?.docs ?? [])
    .flatMap((doc) => doc.content.map((content) => content.text))
    .join("\n")
    .trim();
}

/**
 * Text of a `@doc` written with one literal on a template declaration or its property
 * @param type - Template declaration or one of its properties
 * @returns The literal text, or nothing without such a `@doc`
 */
function writtenDoc(type: Model | ModelProperty): string | undefined {
  const node = type.node;
  if (node?.kind !== SyntaxKind.ModelStatement && node?.kind !== SyntaxKind.ModelProperty)
    return undefined;
  for (const decorator of node.decorators) {
    const [text] = decorator.arguments;
    if (
      decorator.target.kind === SyntaxKind.Identifier &&
      decorator.target.sv === "doc" &&
      decorator.arguments.length === 1 &&
      text?.kind === SyntaxKind.StringLiteral
    )
      return text.value;
  }
  return undefined;
}

/**
 * Field value written over the template parameters
 * @param state - Normalization state resolving referenced declarations
 * @param type - Field type inside the template declaration
 * @param parameters - Template parameter names
 * @returns The use, or nothing when the shape cannot express the type
 */
function genericUse(
  state: CompileState,
  type: Type,
  parameters: readonly string[],
): GenericUse | undefined {
  if (type.kind === "TemplateParameter") {
    const index =
      type.node?.kind === SyntaxKind.TemplateParameterDeclaration
        ? parameters.indexOf(type.node.id.sv)
        : -1;
    return index < 0 ? undefined : { kind: "parameter", index };
  }
  if (type.kind === "Union")
    return type.name === undefined
      ? nullableUse(state, type, parameters)
      : declarationUse(state, type);
  if (type.kind === "Model") {
    if (type.name === "Array" && type.namespace?.name === "TypeSpec")
      return arrayUse(state, type, parameters);
    return type.name ? declarationUse(state, type) : undefined;
  }
  return type.kind === "Scalar" || type.kind === "Enum" ? declarationUse(state, type) : undefined;
}

/**
 * Anonymous union of exactly one value with null
 * @param state - Normalization state resolving referenced declarations
 * @param type - Anonymous union inside the template declaration
 * @param parameters - Template parameter names
 * @returns The nullable use, or nothing for any other union
 */
function nullableUse(
  state: CompileState,
  type: Union,
  parameters: readonly string[],
): GenericUse | undefined {
  const variants = [...type.variants.values()].map((variant) => variant.type);
  const values = variants.filter((variant) => !isNullType(variant));
  if (values.length !== 1 || values.length === variants.length) return undefined;
  const value = genericUse(state, values[0]!, parameters);
  return value && { kind: "nullable", value };
}

/**
 * Intrinsic array inside the template declaration
 * @param state - Normalization state resolving referenced declarations
 * @param type - Intrinsic array model
 * @param parameters - Template parameter names
 * @returns The array use, or nothing when the element is not expressible
 */
function arrayUse(
  state: CompileState,
  type: Model,
  parameters: readonly string[],
): GenericUse | undefined {
  // An array over a template parameter keeps its element only in the template arguments
  const argument = type.templateMapper?.args[0];
  const element = isArrayModelType(type)
    ? type.indexer.value
    : argument?.entityKind === "Type"
      ? argument
      : undefined;
  const use = element && genericUse(state, element, parameters);
  return use && { kind: "array", element: use };
}

/**
 * Reference to a named declaration that does not depend on the template parameters
 * @param state - Normalization state resolving the declaration
 * @param type - Named scalar, model, union or enum
 * @returns The declaration reference, or nothing for an instance over the parameters
 */
function declarationUse(
  state: CompileState,
  type: Type & { readonly kind: "Scalar" | "Model" | "Union" | "Enum" },
): GenericUse | undefined {
  if (
    "templateMapper" in type &&
    type.templateMapper?.args.some(
      (argument) => argument.entityKind === "Type" && argument.kind === "TemplateParameter",
    )
  )
    return undefined;
  return {
    kind: "declaration",
    id: state.resolvers.node(type, getTypeName(type), publicName(state, type)),
  };
}

/**
 * Template parameter names that would hide a referenced declaration inside the shape
 * @param state - Normalization state receiving the failures
 * @param type - Model template declaration
 * @param id - Shape identity
 * @param parameters - Template parameter names
 * @param fields - Fields written over the parameters
 */
function checkShadowing(
  state: CompileState,
  type: Model,
  id: string,
  parameters: readonly string[],
  fields: readonly GenericField[],
): void {
  const referenced = new Set<string>();
  const collect = (use: GenericUse): void => {
    if (use.kind === "declaration") referenced.add(state.types.get(use.id)?.name ?? "");
    else if (use.kind === "array") collect(use.element);
    else if (use.kind === "nullable") collect(use.value);
  };
  for (const field of fields) collect(field.type);
  for (const parameter of parameters)
    if (referenced.has(parameter))
      state.issue(
        "generic-parameter-shadowing",
        type,
        `Template parameter ${parameter} has the name of a declaration the generic shape references`,
        id,
      );
}
