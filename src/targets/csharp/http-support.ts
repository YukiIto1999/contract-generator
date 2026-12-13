/** HTTP primitives that both dependency units need, emitted as source into each */
export const httpCommon = String.raw`
/// <summary>Native HTTP binding primitives</summary>
internal static partial class HttpWire
{
    /// <summary>Strict UTF-8 conversion without replacement</summary>
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);
    /// <summary>Normalized media-type essence</summary>
    /// <param name="value">Header value, or null when the header is absent</param>
    /// <returns>Case-insensitive essence, empty when the header is absent</returns>
    internal static string Essence(string? value) => (value ?? "").Split(';', 2)[0].Trim().ToLowerInvariant();
    /// <summary>Strict UTF-8 boundary without replacement characters</summary>
    /// <param name="bytes">Native message bytes</param>
    /// <param name="text">Decoded JSON text</param>
    /// <returns>Whether the bytes are valid UTF-8</returns>
    internal static bool Utf8(byte[] bytes, out string text) {
        if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) { text = ""; return false; }
        try { text = StrictUtf8.GetString(bytes); return true; }
        catch (DecoderFallbackException) { text = ""; return false; }
    }
}
`;

/** HTTP primitives of the consumer unit */
export const httpClientSupport = String.raw`
/// <summary>Native HTTP binding primitives</summary>
internal static partial class HttpWire
{
    /// <summary>Exact case-insensitive header-name selector</summary>
    /// <param name="response">Native response</param>
    /// <param name="key">Header name</param>
    /// <param name="value">Required exact value</param>
    /// <returns>Whether the header occurs once with exactly this value</returns>
    internal static bool Header(HttpResponseMessage response, string key, string value) =>
        (response.Headers.TryGetValues(key, out var values) || response.Content.Headers.TryGetValues(key, out values)) && values.Count() == 1 && values.First() == value;
    /// <summary>Path segment that carries a parameter text unchanged</summary>
    /// <param name="text">Parameter text</param>
    /// <param name="segment">Percent-encoded segment</param>
    /// <returns>Whether one segment can carry the text, which excludes the empty text and the dot segments</returns>
    internal static bool PathSegment(string text, out string segment)
    {
        segment = text is "" or "." or ".." ? "" : Uri.EscapeDataString(text);
        return segment.Length != 0;
    }
    /// <summary>Header field value that cannot frame another header or request</summary>
    /// <param name="text">Parameter text</param>
    /// <returns>Whether the text holds no control character other than horizontal tab</returns>
    internal static bool HeaderText(string text)
    {
        foreach (char c in text) if ((c < ' ' && c != '\t') || c == '\u007f') return false;
        return true;
    }
    /// <summary>Origin identity of a constructed request URI</summary>
    /// <param name="origin">Configured service origin</param>
    /// <param name="target">Constructed request URI</param>
    /// <returns>Whether scheme, host and port are those of the service origin</returns>
    internal static bool SameOrigin(Uri origin, Uri target) =>
        origin.Scheme == target.Scheme && origin.Host == target.Host && origin.Port == target.Port;
}
`;

/** HTTP primitives of the provider unit */
export const httpProviderSupport = String.raw`
/// <summary>Native HTTP binding primitives</summary>
internal static partial class HttpWire
{
    /// <summary>Segment-aware route matching</summary>
    /// <param name="template">Declared absolute route</param>
    /// <param name="path">Escaped request path</param>
    /// <param name="values">Decoded route parameter values</param>
    /// <returns>Whether the path matches the template segment by segment</returns>
    internal static bool Route(string template, string path, out Dictionary<string, string> values)
    {
        values = new(StringComparer.Ordinal);
        var expected = template.Split('/'); var actual = path.Split('/');
        if (expected.Length != actual.Length) return false;
        for (int i = 0; i < expected.Length; i++)
        {
            if (expected[i].StartsWith('{') && expected[i].EndsWith('}')) values[expected[i][1..^1]] = Uri.UnescapeDataString(actual[i]);
            else if (!string.Equals(expected[i], actual[i], StringComparison.Ordinal)) return false;
        }
        return true;
    }
    /// <summary>Single-valued query parameter extraction</summary>
    /// <param name="uri">Request URI</param>
    /// <param name="key">Wire parameter name</param>
    /// <param name="duplicate">Whether the wire name occurs more than once</param>
    /// <returns>Last present scalar text, or null when absent</returns>
    internal static string? Query(Uri uri, string key, out bool duplicate)
    {
        duplicate = false; string? found = null;
        foreach (var part in uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var pair = part.Split('=', 2);
            if (Uri.UnescapeDataString(pair[0].Replace('+', ' ')) != key) continue;
            if (found is not null) duplicate = true;
            found = Uri.UnescapeDataString((pair.Length == 2 ? pair[1] : "").Replace('+', ' '));
        }
        return found;
    }
    /// <summary>Single positioned violation of a request that never reached the codec</summary>
    /// <param name="path">Pointer of the offending value</param>
    /// <param name="rule">Semantic rule that the request broke</param>
    /// <returns>Rejection without unknown-member observations</returns>
    internal static ContractFailure Reject(string path, string rule) => new([new(path, rule)], []);
}
`;

/** multipart/form-data reading of the provider unit, emitted only for an operation with a multipart request body */
export const httpFormProviderSupport = String.raw`
/// <summary>Native multipart/form-data reading</summary>
internal static partial class HttpWire
{
    /// <summary>JSON object of the parts of a multipart/form-data body</summary>
    /// <param name="body">Complete request body</param>
    /// <param name="contentType">Request Content-Type, whose boundary parameter delimits the parts</param>
    /// <param name="parts">Declared part kind by part name: text, token, json, file or files</param>
    /// <param name="document">JSON object of the parts; an undeclared part becomes a null member</param>
    /// <returns>Pointer of a duplicated or malformed part, the empty pointer for a malformed form, or null when the form is read</returns>
    internal static string? FormDocument(byte[] body, string? contentType, IReadOnlyDictionary<string, string> parts, out string document)
    {
        document = "";
        string? boundary = FormBoundary(contentType);
        if (boundary is null) return "";
        byte[] delimiter = Encoding.ASCII.GetBytes("\r\n--" + boundary);
        ReadOnlySpan<byte> span = body;
        if (!span.StartsWith(delimiter.AsSpan(2))) return "";
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var files = new Dictionary<string, List<(string Type, string? Filename, byte[] Contents)>>(StringComparer.Ordinal);
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            int at = delimiter.Length - 2;
            while (!span[at..].StartsWith("--"u8))
            {
                if (!span[at..].StartsWith("\r\n"u8)) return "";
                int head = span[(at + 2)..].IndexOf("\r\n\r\n"u8);
                if (head < 0 || !Utf8(body[(at + 2)..(at + 2 + head)], out var headers) || !FormHeaders(headers, out var name, out var filename, out var type)) return "";
                int start = at + 2 + head + 4;
                int length = span[start..].IndexOf(delimiter);
                if (length < 0) return "";
                var value = span.Slice(start, length);
                at = start + length + delimiter.Length;
                string pointer = "/" + name.Replace("~", "~0").Replace("/", "~1");
                string kind = parts.GetValueOrDefault(name, "");
                if (kind == "files")
                {
                    if (!files.TryGetValue(name, out var list)) files[name] = list = [];
                    list.Add((type ?? "text/plain", filename, value.ToArray()));
                    continue;
                }
                if (!seen.Add(name)) return pointer;
                writer.WritePropertyName(name);
                try
                {
                    switch (kind)
                    {
                        case "file": WriteFile(writer, type ?? "text/plain", filename, value); break;
                        case "json": writer.WriteRawValue(value); break;
                        case "text": if (!Utf8(value.ToArray(), out var text)) return pointer; writer.WriteStringValue(text); break;
                        case "token": if (!Utf8(value.ToArray(), out var token)) return pointer; writer.WriteRawValue(token); break;
                        default: writer.WriteNullValue(); break;
                    }
                }
                catch (Exception exception) when (exception is JsonException or ArgumentException) { return pointer; }
            }
            foreach (var (member, list) in files)
            {
                writer.WritePropertyName(member);
                writer.WriteStartArray();
                foreach (var file in list) WriteFile(writer, file.Type, file.Filename, file.Contents);
                writer.WriteEndArray();
            }
            writer.WriteEndObject();
        }
        document = Encoding.UTF8.GetString(stream.GetBuffer(), 0, checked((int)stream.Length));
        return null;
    }
    /// <summary>Private file object of one file part</summary>
    /// <param name="writer">JSON output</param>
    /// <param name="type">Part Content-Type, text/plain when the part declares none</param>
    /// <param name="filename">Content-Disposition filename, or null when absent</param>
    /// <param name="contents">Part body</param>
    private static void WriteFile(Utf8JsonWriter writer, string type, string? filename, ReadOnlySpan<byte> contents)
    {
        writer.WriteStartObject();
        writer.WriteString("contentType", type);
        if (filename is not null) writer.WriteString("filename", filename);
        writer.WriteBase64String("contents", contents);
        writer.WriteEndObject();
    }
    /// <summary>RFC 2046 boundary parameter of a multipart Content-Type, unquoted</summary>
    /// <param name="contentType">Request Content-Type, or null when absent</param>
    /// <returns>Boundary, or null when absent or malformed</returns>
    private static string? FormBoundary(string? contentType)
    {
        if (contentType is null) return null;
        foreach (var parameter in contentType.Split(';').Skip(1))
        {
            int equals = parameter.IndexOf('=');
            if (equals < 0 || !parameter[..equals].Trim().Equals("boundary", StringComparison.OrdinalIgnoreCase)) continue;
            string raw = parameter[(equals + 1)..].Trim();
            string value = raw.Length >= 2 && raw[0] == '"' && raw[^1] == '"' ? raw[1..^1] : raw;
            return value.Length is > 0 and <= 70 && !value.EndsWith(' ') && value.All(c => char.IsAsciiLetterOrDigit(c) || "'()+_,-./:=? ".Contains(c)) ? value : null;
        }
        return null;
    }
    /// <summary>Headers of one part: a form-data Content-Disposition with a name and an optional Content-Type, other fields ignored</summary>
    /// <param name="text">Header block without the terminating empty line</param>
    /// <param name="name">Content-Disposition name</param>
    /// <param name="filename">Content-Disposition filename, or null when absent</param>
    /// <param name="type">Part Content-Type, or null when absent</param>
    /// <returns>Whether the headers are well formed</returns>
    private static bool FormHeaders(string text, out string name, out string? filename, out string? type)
    {
        name = ""; filename = null; type = null;
        string? disposition = null;
        foreach (var line in text.Split("\r\n"))
        {
            int colon = line.IndexOf(':');
            if (colon <= 0) return false;
            string key = line[..colon].Trim(), value = line[(colon + 1)..].Trim();
            if (key.Equals("content-disposition", StringComparison.OrdinalIgnoreCase)) { if (disposition is not null) return false; disposition = value; }
            else if (key.Equals("content-type", StringComparison.OrdinalIgnoreCase)) { if (type is not null) return false; type = value; }
        }
        if (disposition is null) return false;
        int semicolon = disposition.IndexOf(';');
        if (semicolon < 0 || !disposition[..semicolon].Trim().Equals("form-data", StringComparison.OrdinalIgnoreCase)) return false;
        var parameters = new Dictionary<string, string>(StringComparer.Ordinal);
        string rest = disposition[(semicolon + 1)..];
        while (rest.Trim().Length != 0)
        {
            string start = rest.TrimStart();
            if (start.StartsWith(';')) start = start[1..];
            int equals = start.IndexOf('=');
            if (equals < 0) return false;
            string key = start[..equals].Trim();
            if (key.Length == 0 || !key.All(c => char.IsAsciiLetterOrDigit(c) || "!#$&+-.^_\u0060|~".Contains(c))) return false;
            string after = start[(equals + 1)..].TrimStart();
            string value, next;
            if (after.StartsWith('"'))
            {
                int close = after.IndexOf('"', 1);
                if (close < 0) return false;
                value = after[1..close]; next = after[(close + 1)..];
            }
            else
            {
                int close = 0;
                while (close < after.Length && after[close] != ';' && !char.IsWhiteSpace(after[close])) close++;
                if (close == 0) return false;
                value = after[..close]; next = after[close..];
            }
            string following = next.TrimStart();
            if (following.Length != 0 && following[0] != ';') return false;
            if (!parameters.TryAdd(key.ToLowerInvariant(), value)) return false;
            rest = next;
        }
        if (!parameters.Remove("name", out var found)) return false;
        name = found; filename = parameters.GetValueOrDefault("filename");
        return true;
    }
}
`;

/** multipart/form-data writing of the consumer unit, emitted only for an operation with a multipart request body */
export const httpFormClientSupport = String.raw`
/// <summary>Native multipart/form-data writing</summary>
internal static partial class HttpWire
{
    /// <summary>multipart/form-data content of a JSON object of parts</summary>
    /// <param name="body">JSON object whose members are the parts</param>
    /// <param name="parts">Declared part kind by part name: text, token, json, file or files</param>
    /// <returns>Form content, or null when a file Content-Type or filename has no part header form</returns>
    internal static HttpContent? FormContent(string body, IReadOnlyDictionary<string, string> parts)
    {
        using var document = JsonDocument.Parse(body);
        var form = new MultipartContent("form-data") { HeaderEncodingSelector = (_, _) => Encoding.UTF8 };
        foreach (var member in document.RootElement.EnumerateObject())
        {
            string kind = parts[member.Name];
            string disposition = "form-data; name=\"" + member.Name + "\"";
            if (kind is "file" or "files")
            {
                foreach (var file in kind == "files" ? member.Value.EnumerateArray().ToArray() : [member.Value])
                {
                    string type = file.GetProperty("contentType").GetString()!;
                    string? filename = file.TryGetProperty("filename", out var given) ? given.GetString() : null;
                    if (!FormMediaType(type) || filename is not null && filename.Any(c => c < ' ' || c == '\u007f' || c == '"' || c == '\\')) { form.Dispose(); return null; }
                    var content = new ByteArrayContent(file.GetProperty("contents").GetBytesFromBase64());
                    content.Headers.TryAddWithoutValidation("Content-Disposition", filename is null ? disposition : disposition + "; filename=\"" + filename + "\"");
                    content.Headers.TryAddWithoutValidation("Content-Type", type);
                    form.Add(content);
                }
                continue;
            }
            var part = kind == "json"
                ? new StringContent(member.Value.GetRawText(), Encoding.UTF8, "application/json")
                : new StringContent(member.Value.ValueKind == JsonValueKind.String ? member.Value.GetString()! : member.Value.GetRawText(), Encoding.UTF8);
            part.Headers.TryAddWithoutValidation("Content-Disposition", disposition);
            form.Add(part);
        }
        return form;
    }
    /// <summary>Whether a media type is a type and a subtype token</summary>
    /// <param name="type">File part Content-Type</param>
    /// <returns>Whether the text has the part header form</returns>
    private static bool FormMediaType(string type)
    {
        int slash = type.IndexOf('/');
        return slash > 0 && FormToken(type[..slash]) && FormToken(type[(slash + 1)..]);
    }
    /// <summary>RFC 9110 token</summary>
    /// <param name="side">Media type or subtype</param>
    /// <returns>Whether the text is a nonempty token</returns>
    private static bool FormToken(string side) => side.Length > 0 && side.All(c => char.IsAsciiLetterOrDigit(c) || "!#$%&'*+.^_\u0060|~-".Contains(c));
}
`;
