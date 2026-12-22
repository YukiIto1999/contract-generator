import {
  getNamespaceFullName,
  type DiagnosticTarget,
  type Model,
  type ModelProperty,
  type Namespace,
  type Operation,
  type Program,
  type Scalar,
  type Type,
} from "@typespec/compiler";
import type { Binding, Encoding } from "../model/contract-model.js";

/** Compiler-resolved decorator arguments with their original application target */
export interface Applied<T> {
  /** Resolved decorator arguments */
  readonly value: T;
  /** Source application rather than the referenced declaration */
  readonly target: DiagnosticTarget;
}

/** Operation profile metadata retained until complete semantic validation */
export interface OperationMetadata {
  /** Explicit mandatory transports */
  readonly publications: Applied<readonly Binding[]>[];
  /** Route declarations including duplicate declarations */
  readonly http: Applied<{
    readonly method: string;
    readonly path: string;
    readonly body?: string;
  }>[];
  /** multipart/form-data body declarations including duplicate declarations */
  readonly multipart: Applied<Readonly<Record<string, number>>>[];
  /** Explicit nonbody field placements */
  readonly parameters: Applied<{
    readonly parameter: string;
    readonly location: string;
    readonly wireName: string;
  }>[];
  /** Explicit HTTP result selectors */
  readonly httpResults: Applied<{
    readonly outcome: string;
    readonly status: number;
    readonly mediaType?: string;
    readonly headers: Readonly<Record<string, string>>;
  }>[];
  /** Credential alternatives of the HTTP route, one per declaration, each naming its scheme models */
  readonly security: Applied<readonly Model[]>[];
  /** Explicit IPC command declarations */
  readonly ipc: Applied<string>[];
  /** Explicit IPC result tags */
  readonly ipcResults: Applied<{ readonly outcome: string; readonly tag: string }>[];
  /** Read operations the input is rebuilt from, one entry per declaration */
  readonly writeBack: Applied<readonly Operation[]>[];
}

/** Credential scheme declared on a model that HTTP security requirements name */
export type AuthSchemeDeclaration =
  | {
      /** Key presented in a header, query parameter or cookie */
      readonly kind: "apiKey";
      /** Location written by the author */
      readonly location: string;
      /** Header, query parameter or cookie name */
      readonly name: string;
    }
  | {
      /** Bearer token of the Authorization header */
      readonly kind: "bearer";
    };

/** Binding-local scalar encoding declaration */
export interface BindingEncoding {
  /** Transport whose representation is overridden */
  readonly binding: Binding;
  /** Representation retained independently of nominal role */
  readonly encoding: Encoding;
}

/** Compiler state keys shared by decorators and the semantic compiler across independently loaded module instances */
export const stateKeys = {
  distinct: Symbol.for("@yukiito1999/contract-generator.distinct"),
  constant: Symbol.for("@yukiito1999/contract-generator.constant"),
  outcomes: Symbol.for("@yukiito1999/contract-generator.outcomes"),
  preserveLexical: Symbol.for("@yukiito1999/contract-generator.preserveLexical"),
  filePart: Symbol.for("@yukiito1999/contract-generator.filePart"),
  operations: Symbol.for("@yukiito1999/contract-generator.operations"),
  encodings: Symbol.for("@yukiito1999/contract-generator.encodings"),
  authSchemes: Symbol.for("@yukiito1999/contract-generator.authSchemes"),
  bodyLimits: Symbol.for("@yukiito1999/contract-generator.bodyLimits"),
  depthLimits: Symbol.for("@yukiito1999/contract-generator.depthLimits"),
} as const;

/**
 * JSON nesting limit declarations of a namespace without last-writer-wins behavior
 * @param program - Compiler program with isolated decorator state
 * @param target - Namespace receiving the declaration
 * @returns Every limit declared on the namespace for conflict validation
 */
export function depthLimitMetadata(program: Program, target: Namespace): Applied<number>[] {
  const map = program.stateMap(stateKeys.depthLimits) as Map<Type, Applied<number>[]>;
  let declarations = map.get(target);
  if (!declarations) {
    declarations = [];
    map.set(target, declarations);
  }
  return declarations;
}

/**
 * Request body limit declarations of an operation or namespace without last-writer-wins behavior
 * @param program - Compiler program with isolated decorator state
 * @param target - Operation or namespace receiving the declaration
 * @returns Every limit declared on the target for conflict validation
 */
export function bodyLimitMetadata(
  program: Program,
  target: Operation | Namespace,
): Applied<number>[] {
  const map = program.stateMap(stateKeys.bodyLimits) as Map<Type, Applied<number>[]>;
  let declarations = map.get(target);
  if (!declarations) {
    declarations = [];
    map.set(target, declarations);
  }
  return declarations;
}

/**
 * Whether a type is the library's streamed file result
 * @param type - Compiler type
 * @returns Whether the type is ContractGenerator.StreamedFile
 */
export function isStreamedFile(type: Type): boolean {
  return (
    type.kind === "Model" &&
    type.name === "StreamedFile" &&
    type.namespace !== undefined &&
    getNamespaceFullName(type.namespace) === "ContractGenerator"
  );
}

/**
 * Operation metadata owned by the current compiler program
 * @param program - Compiler program with isolated decorator state
 * @param operation - Operation receiving the declaration
 * @returns Mutable accumulation record for the operation
 */
export function operationMetadata(program: Program, operation: Operation): OperationMetadata {
  const map = program.stateMap(stateKeys.operations) as Map<Type, OperationMetadata>;
  let metadata = map.get(operation);
  if (!metadata) {
    metadata = {
      publications: [],
      http: [],
      multipart: [],
      parameters: [],
      httpResults: [],
      security: [],
      ipc: [],
      ipcResults: [],
      writeBack: [],
    };
    map.set(operation, metadata);
  }
  return metadata;
}

/**
 * Credential scheme declarations of a model without last-writer-wins behavior
 * @param program - Compiler program with isolated decorator state
 * @param target - Model naming the scheme
 * @returns Every scheme declaration of the model for conflict validation
 */
export function authSchemeMetadata(
  program: Program,
  target: Model,
): Applied<AuthSchemeDeclaration>[] {
  const map = program.stateMap(stateKeys.authSchemes) as Map<
    Type,
    Applied<AuthSchemeDeclaration>[]
  >;
  let entries = map.get(target);
  if (!entries) {
    entries = [];
    map.set(target, entries);
  }
  return entries;
}

/**
 * Whether a model names a credential scheme rather than a payload type
 * @param program - Compiler program with isolated decorator state
 * @param type - Compiler type to classify
 * @returns Whether a scheme decorator was applied to the type
 */
export function isAuthScheme(program: Program, type: Type): boolean {
  return (program.stateMap(stateKeys.authSchemes) as Map<Type, unknown>).has(type);
}

/**
 * Explicit encoding declarations without last-writer-wins behavior
 * @param program - Compiler program with isolated decorator state
 * @param target - Scalar or property receiving the declaration
 * @returns Every binding-local declaration for duplicate validation
 */
export function encodingMetadata(
  program: Program,
  target: Scalar | ModelProperty,
): Applied<BindingEncoding>[] {
  const map = program.stateMap(stateKeys.encodings) as Map<Type, Applied<BindingEncoding>[]>;
  let entries = map.get(target);
  if (!entries) {
    entries = [];
    map.set(target, entries);
  }
  return entries;
}
