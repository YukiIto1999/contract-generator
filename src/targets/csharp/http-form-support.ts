/** multipart/form-data reading of the provider unit, emitted only for an operation with a multipart request body */
export const httpFormProviderSupport = String.raw`
/// <summary>Native multipart/form-data reading</summary>
internal static partial class HttpWire
{
    /// <summary>JSON object of the parts of a multipart/form-data body</summary>
    /// <param name="body">Complete request body</param>
    /// <param name="contentType">Request Content-Type, whose boundary parameter delimits the parts</param>
    /// <param name="parts">Declared part kind by part name: text, token, json, file or files</param>
    /// <param name="limits">Largest accepted part body in bytes by part name, per element of a repeated file part</param>
    /// <param name="maxDepth">Deepest accepted JSON nesting of a json or token part</param>
    /// <param name="document">JSON object of the parts; an undeclared part becomes a null member</param>
    /// <param name="rule">maxBytes for a part beyond its limit, maxDepth for a json or token part nested deeper than maxDepth, otherwise format</param>
    /// <returns>Pointer of a duplicated, malformed or oversized part, the empty pointer for a malformed form or a part nested too deeply, or null when the form is read</returns>
    internal static string? FormDocument(byte[] body, string? contentType, global::System.Collections.Generic.IReadOnlyDictionary<string, string> parts, global::System.Collections.Generic.IReadOnlyDictionary<string, int> limits, int maxDepth, out string document, out string rule)
    {
        document = "";
        rule = "format";
        string? boundary = FormBoundary(contentType);
        if (boundary is null) return "";
        byte[] delimiter = global::System.Text.Encoding.ASCII.GetBytes("\r\n--" + boundary);
        global::System.ReadOnlySpan<byte> span = body;
        if (!span.StartsWith(delimiter.AsSpan(2))) return "";
        var seen = new global::System.Collections.Generic.HashSet<string>(global::System.StringComparer.Ordinal);
        var files = new global::System.Collections.Generic.Dictionary<string, global::System.Collections.Generic.List<(string Type, string? Filename, byte[] Contents)>>(global::System.StringComparer.Ordinal);
        using var stream = new global::System.IO.MemoryStream();
        using (var writer = new global::System.Text.Json.Utf8JsonWriter(stream))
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
                if (limits.TryGetValue(name, out int limit) && value.Length > limit)
                {
                    rule = "maxBytes";
                    return kind == "files" ? pointer + "/" + (files.TryGetValue(name, out var counted) ? counted.Count : 0) : pointer;
                }
                if (kind == "files")
                {
                    if (!files.TryGetValue(name, out var list)) files[name] = list = [];
                    list.Add((type ?? "text/plain", filename, value.ToArray()));
                    continue;
                }
                if (!seen.Add(name)) return pointer;
                if (kind is "json" or "token" && !WithinDepth(value, maxDepth))
                {
                    rule = "maxDepth";
                    return "";
                }
                writer.WritePropertyName(name);
                try
                {
                    switch (kind)
                    {
                        case "file": WriteFile(writer, type ?? "text/plain", filename, value); break;
                        case "json": WriteJson(writer, value); break;
                        case "text": if (!Utf8(value.ToArray(), out var text)) return pointer; writer.WriteStringValue(text); break;
                        case "token": if (!Utf8(value.ToArray(), out _)) return pointer; WriteJson(writer, value); break;
                        default: writer.WriteNullValue(); break;
                    }
                }
                catch (global::System.Exception exception) when (exception is global::System.Text.Json.JsonException or global::System.ArgumentException) { return pointer; }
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
        document = global::System.Text.Encoding.UTF8.GetString(stream.GetBuffer(), 0, checked((int)stream.Length));
        return null;
    }
    /// <summary>Nesting bound of arrays and objects outside string tokens of UTF-8 JSON text</summary>
    /// <param name="json">Part body</param>
    /// <param name="maxDepth">Deepest accepted nesting</param>
    /// <returns>Whether the text nests at most maxDepth deep</returns>
    private static bool WithinDepth(global::System.ReadOnlySpan<byte> json, int maxDepth)
    {
        int depth = 0;
        bool quoted = false;
        for (int i = 0; i < json.Length; i++)
        {
            byte b = json[i];
            if (quoted)
            {
                if (b == (byte)'\\') i++;
                else if (b == (byte)'"') quoted = false;
            }
            else if (b == (byte)'"') quoted = true;
            else if (b is (byte)'[' or (byte)'{') { if (++depth > maxDepth) return false; }
            else if (b is (byte)']' or (byte)'}') depth--;
        }
        return true;
    }
    /// <summary>One complete JSON value of a part whose nesting WithinDepth already bounded, validated without the reader's default nesting quota</summary>
    /// <param name="writer">JSON output</param>
    /// <param name="json">Part body</param>
    /// <exception cref="global::System.Text.Json.JsonException">The part is not one complete JSON value</exception>
    private static void WriteJson(global::System.Text.Json.Utf8JsonWriter writer, global::System.ReadOnlySpan<byte> json)
    {
        var reader = new global::System.Text.Json.Utf8JsonReader(json, new global::System.Text.Json.JsonReaderOptions { MaxDepth = int.MaxValue });
        while (reader.Read()) { }
        writer.WriteRawValue(json, skipInputValidation: true);
    }
    /// <summary>Private file object of one file part</summary>
    /// <param name="writer">JSON output</param>
    /// <param name="type">Part Content-Type, text/plain when the part declares none</param>
    /// <param name="filename">Content-Disposition filename, or null when absent</param>
    /// <param name="contents">Part body</param>
    private static void WriteFile(global::System.Text.Json.Utf8JsonWriter writer, string type, string? filename, global::System.ReadOnlySpan<byte> contents)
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
            if (equals < 0 || !parameter[..equals].Trim().Equals("boundary", global::System.StringComparison.OrdinalIgnoreCase)) continue;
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
            if (key.Equals("content-disposition", global::System.StringComparison.OrdinalIgnoreCase)) { if (disposition is not null) return false; disposition = value; }
            else if (key.Equals("content-type", global::System.StringComparison.OrdinalIgnoreCase)) { if (type is not null) return false; type = value; }
        }
        if (disposition is null) return false;
        int semicolon = disposition.IndexOf(';');
        if (semicolon < 0 || !disposition[..semicolon].Trim().Equals("form-data", global::System.StringComparison.OrdinalIgnoreCase)) return false;
        var parameters = new global::System.Collections.Generic.Dictionary<string, string>(global::System.StringComparer.Ordinal);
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
    internal static global::System.Net.Http.HttpContent? FormContent(string body, global::System.Collections.Generic.IReadOnlyDictionary<string, string> parts)
    {
        // The body is the request codec's own encoding of a validated value, whose json parts the contract's depth limit bounds rather than the reader's default
        using var document = global::System.Text.Json.JsonDocument.Parse(body, new global::System.Text.Json.JsonDocumentOptions { MaxDepth = int.MaxValue });
        var form = new global::System.Net.Http.MultipartContent("form-data") { HeaderEncodingSelector = (_, _) => global::System.Text.Encoding.UTF8 };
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
                    var content = new global::System.Net.Http.ByteArrayContent(file.GetProperty("contents").GetBytesFromBase64());
                    content.Headers.TryAddWithoutValidation("Content-Disposition", filename is null ? disposition : disposition + "; filename=\"" + filename + "\"");
                    content.Headers.TryAddWithoutValidation("Content-Type", type);
                    form.Add(content);
                }
                continue;
            }
            var part = kind == "json"
                ? new global::System.Net.Http.StringContent(member.Value.GetRawText(), global::System.Text.Encoding.UTF8, "application/json")
                : new global::System.Net.Http.StringContent(member.Value.ValueKind == global::System.Text.Json.JsonValueKind.String ? member.Value.GetString()! : member.Value.GetRawText(), global::System.Text.Encoding.UTF8);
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
