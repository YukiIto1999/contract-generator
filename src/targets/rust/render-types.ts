import type { ContractType } from "../../model/contract-model.js";
import type { RustContext } from "./context.js";
import { buildUse } from "./defaults.js";
import { doc, snake } from "./naming.js";
import { renderAcceptance } from "./render-acceptance.js";
import { renderArray } from "./render-array.js";
import { renderClosed } from "./render-closed.js";
import { renderObject } from "./render-object.js";
import { renderScalar } from "./render-scalar.js";
import { renderUnion } from "./render-union.js";
import { useType } from "./storage.js";
import { renderDecode } from "./render-decode.js";
import { renderEncode } from "./render-encode.js";
import { renderOwnership } from "./render-ownership.js";
import { typesPreamble, typesSupport } from "./runtime.js";
import { jsonDepthLimitSupport } from "./runtime-json.js";
import { reachable } from "./support.js";

/** Rust declaration and codecs of one canonical type
 * @param ctx - Resolved generation context
 * @param type - Canonical declaration
 * @returns Rust source of the declaration
 */
function renderType(ctx: RustContext, type: ContractType): string {
  switch (type.kind) {
    case "scalar":
      return renderScalar(ctx, type);
    case "object":
      return renderObject(ctx, type);
    case "array":
      return renderArray(ctx, type);
    case "union":
      return renderUnion(ctx, type);
    case "enum":
    case "literal":
      return renderClosed(type);
  }
}

/** Values of the `@constant` models as associated functions of the models they extend
 * @param ctx - Resolved generation context
 * @returns Rust impl blocks, empty without constants
 */
function renderConstants(ctx: RustContext): string {
  return (ctx.model.constants ?? [])
    .map(
      (constant) => `impl ${useType(ctx, constant.type)} {
${doc(constant.description, `Contract constant ${constant.name}`)}
#[must_use]
pub fn ${snake(constant.name)}() -> Self ${buildUse(ctx, constant.type, constant.value)!}
}
`,
    )
    .join("");
}

/** Generated declarations of the pure Rust types dependency unit
 * @param ctx - Resolved generation context
 * @returns Rust declarations that still require the codec vocabulary
 */
export function renderTypes(ctx: RustContext): string {
  return (
    ctx.model.types.map((type) => renderType(ctx, type)).join("\n") +
    renderConstants(ctx) +
    renderAcceptance(ctx) +
    renderOwnership(ctx) +
    renderDecode(ctx) +
    renderEncode(ctx)
  );
}

/** Complete types crate source retaining only reachable codec support
 *
 * The codec vocabulary lives in the `runtime` module and reaches the crate root through a glob
 * re-export, so a contract declaration of the same name shadows it at the root while generated
 * code keeps addressing the vocabulary as `runtime::Name`.
 * @param declarations - Every generated declaration of the unit
 * @param maxJsonDepth - Deepest accepted JSON nesting of the contract
 * @returns Deterministic Rust source without unused helpers
 */
export function assembleTypes(declarations: string, maxJsonDepth: number): string {
  const [crateDoc, vocabulary] = typesPreamble.split(/(?<=^[^\n]*\n)/);
  const support = [...typesSupport, jsonDepthLimitSupport(maxJsonDepth)];
  return `${crateDoc}/// Codec vocabulary shared by every generated declaration\n#[macro_use]\npub mod runtime {\n${vocabulary}${reachable(declarations, support)}}\npub use runtime::*;\n${declarations}`;
}
