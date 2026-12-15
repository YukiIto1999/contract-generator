import type { MultipartPart } from "../../model/binding-model.js";
import type { Field } from "../../model/contract-model.js";
import { hasBaseChecks } from "./checks.js";
import { decodeUse, encodeUse } from "./codec-use.js";
import { node, type RustContext } from "./context.js";
import type { HttpProjectionPlan } from "./http-projection-plan.js";
import { parameterValue } from "./http-parameters.js";
import { key, quote, snake } from "./naming.js";

/** Placement text of an encoded scalar `text`: a JSON string token loses its quotes, any other token stays as spelled */
export const unquotedText = `if text.starts_with('"') { let Ok(value) = serde_json::from_str::<::std::string::String>(&text) else { panic!("encoded scalar string"); }; value } else { text }`;

/** RFC 6901 pointer of a top-level member
 * @param name - Member wire name
 * @returns Escaped pointer
 */
function memberPointer(name: string): string {
  return `/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

/** Private document assembled from the parts of a multipart/form-data body
 * @param ctx - Rendering context
 * @param plan - Resolved request projection
 * @param parts - Declared parts
 * @returns Part reading statements filling `parameters`
 */
function multipartParameters(
  ctx: RustContext,
  plan: HttpProjectionPlan,
  parts: readonly MultipartPart[],
): string {
  const fields = parts.map((part) => ({
    part,
    field: plan.input.fields.find((field) => field.name === part.parameter)!,
  }));
  const single = (wire: string, read: string) =>
    `{ if parameters.contains_key(${quote(wire)}) { return Err(form_violation(${quote(memberPointer(wire))})); } let id = ${read}; parameters.insert(${quote(wire)}.into(), id); }`;
  const arms = fields.map(({ part, field }) => {
    const wire = field.wireName;
    const path = quote(memberPointer(wire));
    const read =
      part.kind === "file"
        ? part.repeated
          ? `repeated_${snake(field.name)}.push(form_file(&mut json, part))`
          : single(wire, "form_file(&mut json, part)")
        : part.kind === "json"
          ? single(wire, `form_json(&mut json, &part, ${path})?`)
          : single(
              wire,
              `{ let text = form_text(&part, ${path})?; let value = ${parameterValue(ctx, field)}; json.nodes.push(value); json.nodes.len() - 1 }`,
            );
    if (part.maxBytes === undefined) return `${quote(wire)} => ${read},`;
    const limited = part.repeated
      ? `&format!("{}/{}", ${path}, repeated_${snake(field.name)}.len())`
      : path;
    return `${quote(wire)} => { if part.body.len() > ${part.maxBytes} { return Err(form_limit(${limited})); } ${read} }`;
  });
  const repeated = fields.filter(({ part }) => part.repeated);
  return `${repeated.map(({ field }) => `let mut repeated_${snake(field.name)} = ::std::vec::Vec::new();`).join(" ")}
    let Some(received) = form_parts(content_type, &body.unwrap_or_default()) else { return Err(form_violation("")); };
    for part in received {
        match part.name.as_str() {
            ${arms.join("\n")}
            _ => { if parameters.contains_key(&part.name) { return Err(form_violation(&format!("/{}", part.name.replace('~', "~0").replace('/', "~1")))); } json.nodes.push(_JsonNode::Null); parameters.insert(part.name, json.nodes.len() - 1); }
        }
    }
    ${repeated.map(({ field }) => `json.nodes.push(_JsonNode::Array(repeated_${snake(field.name)})); parameters.insert(${quote(field.wireName)}.into(), json.nodes.len() - 1);`).join(" ")}`;
}

/** Raw body field completion without a binary text roundtrip
 * @param ctx - Rendering context
 * @param field - Raw body field
 * @returns Field candidate binding
 */
function rawMember(ctx: RustContext, field: Field): string {
  const scalar = node(ctx, field.type.id);
  const role =
    scalar.kind === "scalar" && scalar.role !== null ? node(ctx, scalar.role).name : undefined;
  const check =
    scalar.kind === "scalar" && scalar.role === scalar.id && hasBaseChecks(scalar)
      ? `_check_${key(scalar)}(&value, path, state);`
      : "";
  return `let field_${snake(field.name)} = { ${!field.optional || check !== "" ? `let path = state.child(0, ${quote(field.wireName)});` : ""} match body { Some(bytes) => { let value = ${role === undefined ? "bytes" : `${role}(bytes)`}; ${check} Some(${field.optional ? "Some(value)" : "value"}) }, None => ${field.optional ? "Some(None)" : '{ state.reject(path, "required"); None }'} } };`;
}

/** Nonbody field decoding from the private projected document
 * @param ctx - Rendering context
 * @param field - Input member
 * @returns Field candidate binding
 */
function decodedMember(ctx: RustContext, field: Field): string {
  const decoded = decodeUse(ctx, field.type, "value", "path");
  return `let field_${snake(field.name)} = { let path = state.child(0, ${quote(field.wireName)}); ${field.optional ? `match parameters.remove(${quote(field.wireName)}) { None => Some(None), Some(value) => ${decoded}.map(Some) }` : `required(parameters.remove(${quote(field.wireName)}), path, state).and_then(|value| ${decoded})`} };`;
}

/** Borrowed member encoding with optional presence preservation
 * @param ctx - Rendering context
 * @param field - Canonical member
 * @param expression - Expression using the encoded `text`
 * @returns Member encoding statements
 */
export function encodedMember(ctx: RustContext, field: Field, expression: string): string {
  const encode = `let text = ${encodeUse(ctx, field.type, "value")}; ${expression}`;
  return field.optional
    ? `if let Some(value) = input.${snake(field.name)}() { ${encode} }`
    : `{ let value = input.${snake(field.name)}(); ${encode} }`;
}

/** Private document initialization from the selected HTTP body
 * @param ctx - Rendering context
 * @param plan - Resolved request projection
 * @returns Body parsing and parameter ownership statements
 */
export function initialHttpBody(ctx: RustContext, plan: HttpProjectionPlan): string {
  const { http, fields, raw, bodyField, otherFields } = plan;
  if (http.body.kind === "multipart")
    return `let mut json = _Json { nodes: ::std::vec::Vec::new(), root: 0 }; let mut parameters = std::collections::BTreeMap::new(); ${multipartParameters(ctx, plan, http.body.parts)}`;
  return http.body.kind === "parameters"
    ? `let mut json = match body { Some(body) if !body.is_empty() => parse_json_bytes(&body)?, _ => _Json { nodes: vec![_JsonNode::Object(std::collections::BTreeMap::new())], root: 0 } }; let _JsonNode::Object(${fields.length > 0 ? "mut " : ""}parameters) = json.take(json.root) else { return Err(json_failure()); };`
    : raw === undefined && bodyField !== undefined
      ? `let mut json = match body { Some(body) if !body.is_empty() => parse_json_bytes(&body)?, _ => _Json { nodes: ::std::vec::Vec::new(), root: 0 } }; let mut parameters = std::collections::BTreeMap::new(); if !json.nodes.is_empty() { parameters.insert(${quote(bodyField.wireName)}.into(), json.root); }`
      : `${raw === undefined || otherFields.length > 0 ? "let mut json = _Json { nodes: ::std::vec::Vec::new(), root: 0 };" : ""} let ${fields.length > 0 || (raw !== undefined && otherFields.length > 0) ? "mut " : ""}parameters = std::collections::BTreeMap::new();`;
}

/** Input completion across the private document and raw body seam
 * @param ctx - Rendering context
 * @param plan - Resolved request projection
 * @returns Input candidate decoding statements
 */
export function decodedHttpBody(ctx: RustContext, plan: HttpProjectionPlan): string {
  const { input, raw, otherFields } = plan;
  return raw === undefined
    ? `let root = json.nodes.len(); json.nodes.push(_JsonNode::Object(parameters)); let value = _decode_${key(input)}(&mut json, root, runtime::Binding::Http, None, 0, &mut state);`
    : `let value = { let state = &mut state; ${otherFields.length > 0 ? "let json = &mut json; let binding = runtime::Binding::Http;" : ""} ${input.fields.map((field) => (field === raw ? rawMember(ctx, field) : decodedMember(ctx, field))).join("\n")} unknown(parameters, 0, state); _complete_${key(input)}(0, state${input.fields.map((field) => `, field_${snake(field.name)}`).join("")}) };`;
}

/** Owned HTTP body encoding with raw byte preservation
 * @param ctx - Rendering context
 * @param plan - Resolved request projection
 * @returns Optional body binding statements
 */
export function encodedHttpBody(ctx: RustContext, plan: HttpProjectionPlan): string {
  const { http, input, fields, bodyField, raw } = plan;
  if (http.body.kind === "multipart") {
    const parts = http.body.parts.map((part) => {
      const field = input.fields.find((candidate) => candidate.name === part.parameter)!;
      const wire = quote(field.wireName);
      return encodedMember(
        ctx,
        field,
        part.kind === "file"
          ? `form_files(&mut form, ${wire}, &text, ${part.repeated})?;`
          : part.kind === "json"
            ? `form.push((form_head(${wire}, "application/json", None), bytes::Bytes::from(text)));`
            : `form.push((form_head(${wire}, "text/plain; charset=utf-8", None), bytes::Bytes::from(${unquotedText})));`,
      );
    });
    return `let mut form = ::std::vec::Vec::new(); ${parts.join("\n")} let (content_type, body) = form_body(form); let body = Some(body);`;
  }
  if (http.body.kind === "parameters") {
    const placed = new Set(fields.map((field) => field.name));
    const bodyFields = input.fields.filter((field) => !placed.has(field.name));
    return `let mut body = ::std::string::String::from("{"); ${bodyFields.map((field) => encodedMember(ctx, field, `if body.len() > 1 { body.push(','); } body.push_str(${quote(`${JSON.stringify(field.wireName)}:`)}); body.push_str(&text);`)).join("\n")} body.push('}'); let body = Some(bytes::Bytes::from(body));`;
  }
  if (bodyField !== undefined && raw === undefined) {
    return bodyField.optional
      ? `let mut body = None; ${encodedMember(ctx, bodyField, "body = Some(bytes::Bytes::from(text));")}`
      : `let body = { let value = input.${snake(bodyField.name)}(); Some(bytes::Bytes::from(${encodeUse(ctx, bodyField.type, "value")})) };`;
  }
  if (raw !== undefined) {
    const scalar = node(ctx, raw.type.id);
    const nominal = scalar.kind === "scalar" && scalar.role !== null;
    const member = snake(raw.name);
    return `let (${input.fields.map((field) => (field === raw ? `${member},` : "_,")).join(" ")}) = input.into_parts(); let body = ${raw.optional ? `${member}.map(|value| ${nominal ? "value.into_value()" : "value"})` : `Some(${member}${nominal ? ".into_value()" : ""})`};`;
  }
  return "let body = None;";
}
