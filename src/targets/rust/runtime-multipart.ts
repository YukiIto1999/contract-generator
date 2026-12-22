import { support, type Support } from "./support.js";

/** Private multipart/form-data reading and writing, reached only by operations with a multipart request body */
export const multipartSupport: readonly Support[] = [
  support(
    "_FormPart",
    String.raw`/// One received multipart/form-data part
pub(crate) struct _FormPart {
    /// Content-Disposition name
    pub(crate) name: String,
    /// Content-Disposition filename
    pub(crate) filename: Option<String>,
    /// Part Content-Type
    pub(crate) content_type: Option<String>,
    /// Part body
    pub(crate) body: bytes::Bytes,
}
`,
    "type",
  ),
  support(
    "form_parts",
    String.raw`/// Parts of a multipart/form-data body without preamble, each delimited by CRLF and the boundary
///
/// - content_type: request Content-Type header value
/// - body: complete request body
/// - Return: parts in body order, absent when the boundary, a delimiter or part headers are malformed
pub(crate) fn form_parts(content_type: Option<&str>, body: &bytes::Bytes) -> Option<Vec<_FormPart>> {
    let boundary = form_boundary(content_type?)?;
    let delimiter = format!("\r\n--{boundary}").into_bytes();
    if !body.starts_with(&delimiter[2..]) { return None; }
    let mut parts = Vec::new();
    let mut at = delimiter.len() - 2;
    while !body[at..].starts_with(b"--") {
        if !body[at..].starts_with(b"\r\n") { return None; }
        let end = at + 2 + find_bytes(&body[at + 2..], b"\r\n\r\n")?;
        let (name, filename, content_type) = form_headers(std::str::from_utf8(&body[at + 2..end]).ok()?)?;
        let close = end + 4 + find_bytes(&body[end + 4..], &delimiter)?;
        parts.push(_FormPart { name, filename, content_type, body: body.slice(end + 4..close) });
        at = close + delimiter.len();
    }
    Some(parts)
}
`,
  ),
  support(
    "find_bytes",
    String.raw`/// First position of a byte sequence
pub(crate) fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> { haystack.windows(needle.len()).position(|window| window == needle) }
`,
  ),
  support(
    "form_boundary",
    String.raw`/// RFC 2046 boundary parameter of a multipart Content-Type, unquoted
pub(crate) fn form_boundary(content_type: &str) -> Option<&str> {
    let raw = content_type.split(';').skip(1).find_map(|parameter| parameter.split_once('=').filter(|(name, _)| name.trim().eq_ignore_ascii_case("boundary")).map(|(_, value)| value.trim()))?;
    let value = if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') { &raw[1..raw.len() - 1] } else { raw };
    let allowed = |c: char| c.is_ascii_alphanumeric() || "'()+_,-./:=? ".contains(c);
    (!value.is_empty() && value.len() <= 70 && !value.ends_with(' ') && value.chars().all(allowed)).then_some(value)
}
`,
  ),
  support(
    "form_headers",
    String.raw`/// Headers of one part: a form-data Content-Disposition with a name and an optional Content-Type, other fields ignored
///
/// - text: header block without the terminating empty line
/// - Return: name, filename and Content-Type, absent when malformed
pub(crate) fn form_headers(text: &str) -> Option<(String, Option<String>, Option<String>)> {
    let mut disposition = None;
    let mut content_type = None;
    for line in text.split("\r\n") {
        let (name, value) = line.split_once(':').filter(|(name, _)| !name.is_empty())?;
        let slot = if name.trim().eq_ignore_ascii_case("content-disposition") { &mut disposition } else if name.trim().eq_ignore_ascii_case("content-type") { &mut content_type } else { continue };
        if slot.replace(value.trim()).is_some() { return None; }
    }
    let (kind, mut rest) = disposition?.split_once(';')?;
    if !kind.trim().eq_ignore_ascii_case("form-data") { return None; }
    let mut parameters = std::collections::BTreeMap::new();
    while !rest.trim().is_empty() {
        let (key, after) = rest.trim_start().strip_prefix(';').unwrap_or(rest.trim_start()).split_once('=')?;
        let key = key.trim();
        if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || "!#$&+-.^_${"`"}|~".contains(c)) { return None; }
        let after = after.trim_start();
        let (value, next) = if let Some(quoted) = after.strip_prefix('"') { let close = quoted.find('"')?; (&quoted[..close], &quoted[close + 1..]) } else { let close = after.find(|c: char| c == ';' || c.is_whitespace()).unwrap_or(after.len()); if close == 0 { return None; } (&after[..close], &after[close..]) };
        if !next.trim_start().is_empty() && !next.trim_start().starts_with(';') { return None; }
        if parameters.insert(key.to_ascii_lowercase(), value.to_owned()).is_some() { return None; }
        rest = next;
    }
    let name = parameters.remove("name")?;
    Some((name, parameters.remove("filename"), content_type.map(str::to_owned)))
}
`,
  ),
  support(
    "form_violation",
    String.raw`/// Rejection of a malformed form, a duplicated part or a malformed part value
pub(crate) fn form_violation(path: &str) -> ValidationFailure { ValidationFailure { violations: vec![Violation { path: path.to_owned(), rule: "format".into() }], diagnostics: vec![] } }
`,
  ),
  support(
    "form_limit",
    String.raw`/// Rejection of a part whose body exceeds its declared size limit
pub(crate) fn form_limit(path: &str) -> ValidationFailure { ValidationFailure { violations: vec![Violation { path: path.to_owned(), rule: "maxBytes".into() }], diagnostics: vec![] } }
`,
  ),
  support(
    "form_text",
    String.raw`/// UTF-8 text of a text part
pub(crate) fn form_text(part: &_FormPart, path: &str) -> Result<String, ValidationFailure> { String::from_utf8(part.body.to_vec()).map_err(|_| form_violation(path)) }
`,
  ),
  support(
    "form_json",
    String.raw`/// JSON part document moved into the private document
///
/// - json: private document receiving the nodes
/// - part: received JSON part
/// - path: RFC 6901 pointer of the part member
/// - Return: root identifier of the moved document
/// # Errors
/// Malformed JSON with violations below the member, or nesting past the depth limit at the root
pub(crate) fn form_json(json: &mut _Json, part: &_FormPart, path: &str) -> Result<usize, ValidationFailure> {
    let parsed = parse_json_bytes(&part.body).map_err(|mut failure| { for violation in &mut failure.violations { if violation.rule != "maxDepth" { violation.path.insert_str(0, path); } } failure })?;
    let offset = json.nodes.len();
    json.nodes.extend(parsed.nodes.into_iter().map(|node| match node {
        _JsonNode::Array(items) => _JsonNode::Array(items.into_iter().map(|id| id + offset).collect()),
        _JsonNode::Object(members) => _JsonNode::Object(members.into_iter().map(|(key, id)| (key, id + offset)).collect()),
        other => other,
    }));
    Ok(parsed.root + offset)
}
`,
  ),
  support(
    "form_file",
    String.raw`/// File part as the private file object: its Content-Type, which defaults to text/plain, its filename and base64 contents
pub(crate) fn form_file(json: &mut _Json, part: _FormPart) -> usize {
    let mut members = std::collections::BTreeMap::new();
    let mut push = |json: &mut _Json, key: &str, text: String| { json.nodes.push(_JsonNode::String(text)); members.insert(key.to_owned(), json.nodes.len() - 1); };
    push(json, "contentType", part.content_type.unwrap_or_else(|| "text/plain".to_owned()));
    if let Some(filename) = part.filename { push(json, "filename", filename); }
    push(json, "contents", base64_engine("base64").encode(&part.body));
    json.nodes.push(_JsonNode::Object(members));
    json.nodes.len() - 1
}
`,
  ),
  support(
    "form_files",
    String.raw`/// Encoded file objects as parts of one member, absent when a Content-Type or filename has no part header form
///
/// - form: parts collected so far
/// - name: member wire name
/// - text: JSON text of one file object, or of an array of them when repeated
/// - repeated: whether the member is an array of file objects
/// # Panics
/// Encoded text that is not a file object or its array
pub(crate) fn form_files(form: &mut Vec<(String, bytes::Bytes)>, name: &str, text: &str, repeated: bool) -> Option<()> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else { panic!("an encoded file part is JSON") };
    let files = if repeated { let Some(files) = value.as_array() else { panic!("an encoded repeated file part is an array") }; files.clone() } else { vec![value] };
    for file in files {
        let field = |key: &str| file.get(key).and_then(serde_json::Value::as_str);
        let Some(content_type) = field("contentType") else { panic!("an encoded file part has a Content-Type") };
        let media = |side: &str| !side.is_empty() && side.chars().all(|c| c.is_ascii_alphanumeric() || "!#$%&'*+.^_${"`"}|~-".contains(c));
        if !content_type.split_once('/').is_some_and(|(kind, subtype)| media(kind) && media(subtype)) { return None; }
        let filename = field("filename");
        if filename.is_some_and(|filename| filename.chars().any(|c| c < ' ' || c == '\u{7f}' || c == '"' || c == '\\')) { return None; }
        let Some(encoded) = field("contents") else { panic!("an encoded file part has contents") };
        let Ok(contents) = base64_engine("base64").decode(encoded) else { panic!("encoded file contents are base64") };
        form.push((form_head(name, content_type, filename), bytes::Bytes::from(contents)));
    }
    Some(())
}
`,
  ),
  support(
    "form_head",
    String.raw`/// Part headers ending with the empty line
pub(crate) fn form_head(name: &str, content_type: &str, filename: Option<&str>) -> String {
    format!("Content-Disposition: form-data; name=\"{name}\"{}\r\nContent-Type: {content_type}\r\n\r\n", filename.map_or(String::new(), |filename| format!("; filename=\"{filename}\"")))
}
`,
  ),
  support(
    "form_body",
    String.raw`/// multipart/form-data body with a boundary absent from every part body
///
/// - form: part headers and bodies in order
/// - Return: Content-Type with its boundary and the body
pub(crate) fn form_body(form: Vec<(String, bytes::Bytes)>) -> (String, bytes::Bytes) {
    let mut attempt = 0_u64;
    let boundary = loop {
        let candidate = format!("contract-generator-{attempt}");
        let delimiter = format!("--{candidate}");
        if form.iter().all(|(_, body)| find_bytes(body, delimiter.as_bytes()).is_none()) { break candidate; }
        attempt += 1;
    };
    let mut body = Vec::new();
    for (head, part) in form { body.extend_from_slice(format!("--{boundary}\r\n{head}").as_bytes()); body.extend_from_slice(&part); body.extend_from_slice(b"\r\n"); }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), bytes::Bytes::from(body))
}
`,
  ),
];
