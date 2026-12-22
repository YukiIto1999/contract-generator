/** Standard JSON boundary primitives shared by every generated codec */
export const runtimeWire = String.raw`
/// <summary>Standard JSON codec primitives</summary>
internal static partial class Wire
{
    /// <summary>Strict Unicode conversion without replacement</summary>
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);
    /// <summary>JSON writer policy without a contract nesting quota</summary>
    internal static readonly JsonWriterOptions WriterOptions = new() { MaxDepth = int.MaxValue };
    /// <summary>JSON text nested deeper than the contract accepts</summary>
    internal sealed class DepthException() : JsonException("JSON nesting exceeds the contract depth limit");
    /// <summary>Strict complete JSON text acceptance</summary>
    /// <param name="json">Raw UTF-16 JSON text</param>
    /// <param name="maxDepth">Deepest accepted nesting of arrays and objects, int.MaxValue for text the generated code composed from already bounded parts</param>
    /// <returns>Owned validated JSON document</returns>
    /// <exception cref="DepthException">The text nests deeper than maxDepth</exception>
    internal static JsonDocument Parse(string json, int maxDepth = JsonDepthLimit)
    {
        if (json is null || json.Length > 0 && json[0] == '\uFEFF') throw new JsonException("Invalid JSON text");
        if (maxDepth != int.MaxValue) Depth(json, maxDepth);
        byte[] bytes;
        try { bytes = StrictUtf8.GetBytes(json); }
        catch (EncoderFallbackException exception) { throw new JsonException("Invalid JSON Unicode", exception); }
        JsonDocument document;
        try { document = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = int.MaxValue, AllowDuplicateProperties = false }); }
        catch (InvalidOperationException exception) { throw new JsonException("Invalid JSON Unicode", exception); }
        try { EscapedScalars(json); return document; }
        catch { document.Dispose(); throw; }
    }
    /// <summary>Nesting bound of arrays and objects outside string tokens, checked before the document is built</summary>
    /// <param name="json">Raw UTF-16 JSON text</param>
    /// <param name="maxDepth">Deepest accepted nesting</param>
    /// <exception cref="DepthException">The text nests deeper than maxDepth</exception>
    private static void Depth(string json, int maxDepth)
    {
        int depth = 0;
        bool quoted = false;
        for (int i = 0; i < json.Length; i++)
        {
            char ch = json[i];
            if (quoted)
            {
                if (ch == '\\') i++;
                else if (ch == '"') quoted = false;
            }
            else if (ch == '"') quoted = true;
            else if (ch is '[' or '{') { if (++depth > maxDepth) throw new DepthException(); }
            else if (ch is ']' or '}') depth--;
        }
    }
    /// <summary>Unicode scalar escape acceptance after standard JSON grammar validation</summary>
    /// <param name="json">Grammar-validated JSON text</param>
    private static void EscapedScalars(string json)
    {
        for (int i = 0; i < json.Length; i++)
        {
            if (json[i] != '\\') continue;
            if (json[++i] != 'u') continue;
            int scalar = int.Parse(json.AsSpan(i + 1, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            i += 4;
            if (scalar is >= 0xDC00 and <= 0xDFFF) throw new JsonException("Unpaired low surrogate escape");
            if (scalar is < 0xD800 or > 0xDBFF) continue;
            if (i + 6 >= json.Length || json[i + 1] != '\\' || json[i + 2] != 'u') throw new JsonException("Unpaired high surrogate escape");
            int low = int.Parse(json.AsSpan(i + 3, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            if (low is < 0xDC00 or > 0xDFFF) throw new JsonException("Unpaired high surrogate escape");
            i += 6;
        }
    }
    /// <summary>RFC 6901 pointer extension</summary>
    /// <param name="path">Parent pointer</param>
    /// <param name="key">Unescaped segment</param>
    /// <returns>Extended pointer</returns>
    internal static Wire.Path At(Wire.Path path, string key) => path.Append(key);
    /// <summary>Nonthrowing string extraction because unpaired surrogate escapes are invalid text rather than defects</summary>
    /// <param name="element">JSON string element</param>
    /// <param name="c">Violation accumulator of the current boundary</param>
    /// <param name="path">Pointer of the string</param>
    /// <param name="value">Decoded UTF-16 text</param>
    /// <returns>Whether the text is valid</returns>
    internal static bool TryString(JsonElement element, ReadContext c, Wire.Path path, out string value)
    {
        try { value = element.GetString()!; return true; }
        catch (InvalidOperationException) { value = ""; c.Add(path, "format"); return false; }
    }
    /// <summary>Nonthrowing property-name extraction because unpaired surrogate escapes are invalid text rather than defects</summary>
    /// <param name="property">JSON object member</param>
    /// <param name="c">Violation accumulator of the current boundary</param>
    /// <param name="path">Pointer of the containing object</param>
    /// <param name="name">Decoded UTF-16 member name</param>
    /// <returns>Whether the name is valid</returns>
    internal static bool TryName(JsonProperty property, ReadContext c, Wire.Path path, out string name)
    {
        try { name = property.Name; return true; }
        catch (InvalidOperationException) { name = ""; c.Add(path, "format"); return false; }
    }
    /// <summary>Public standard-parser boundary with a fresh accumulator</summary>
    /// <typeparam name="T">Contract representation</typeparam>
    /// <param name="json">Complete JSON text</param>
    /// <param name="read">Generated reader</param>
    /// <param name="binding">Binding name, http or ipc</param>
    /// <returns>Atomic decoded result</returns>
    internal static Result<Accepted<T>, ContractFailure> Decode<T>(string json, Func<JsonElement, ReadContext, Wire.Path, string, string?, T> read, string binding) => Decode(json, read, binding, new ReadContext());
    /// <summary>Standard-parser boundary continuing an accumulator that already holds observations</summary>
    /// <typeparam name="T">Contract representation</typeparam>
    /// <param name="json">Complete JSON text</param>
    /// <param name="read">Generated reader</param>
    /// <param name="binding">Binding name, http or ipc</param>
    /// <param name="c">Accumulator that carries earlier observations into the result</param>
    /// <param name="maxDepth">Deepest accepted nesting, int.MaxValue for text composed from already bounded parts</param>
    /// <returns>Atomic decoded result</returns>
    internal static Result<Accepted<T>, ContractFailure> Decode<T>(string json, Func<JsonElement, ReadContext, Wire.Path, string, string?, T> read, string binding, ReadContext c, int maxDepth = JsonDepthLimit)
    {
        try
        {
            using var document = Parse(json, maxDepth);
            return c.Finish(read(document.RootElement, c, "", binding, null));
        }
        catch (DepthException) { c.Add("", "maxDepth"); return c.Finish(default(T)!); }
        catch (JsonException) { c.Add("", "json"); return c.Finish(default(T)!); }
    }
    /// <summary>Generated constant construction from the exact HTTP JSON text that the profile accepted</summary>
    /// <typeparam name="T">Contract representation</typeparam>
    /// <param name="json">HTTP-encoded constant</param>
    /// <param name="read">Generated reader of the constant's type</param>
    /// <returns>Completed constant</returns>
    /// <exception cref="InvalidOperationException">A generated constant that its own contract rejects</exception>
    internal static T Constant<T>(string json, Func<JsonElement, ReadContext, Wire.Path, string, string?, T> read)
    {
        using var document = Parse(json, int.MaxValue);
        var context = new ReadContext();
        var value = read(document.RootElement, context, "", "http", null);
        return context.IsValid ? value : throw new InvalidOperationException("Invalid generated constant");
    }
    /// <summary>Standard JSON output boundary</summary>
    /// <typeparam name="T">Contract representation</typeparam>
    /// <param name="value">Completed value</param>
    /// <param name="write">Generated writer</param>
    /// <param name="binding">Binding name, http or ipc</param>
    /// <returns>UTF-8 JSON text</returns>
    internal static string Encode<T>(T value, Action<Utf8JsonWriter, T, string, string?> write, string binding)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, WriterOptions)) write(writer, value, binding, null);
        return Encoding.UTF8.GetString(stream.GetBuffer(), 0, checked((int)stream.Length));
    }
    /// <summary>Unicode scalar sequence validation</summary>
    /// <param name="value">UTF-16 input</param>
    /// <param name="minimum">Minimum code point count, if restricted</param>
    /// <param name="maximum">Maximum code point count, if restricted</param>
    /// <param name="uuid">Whether the text must spell a UUID</param>
    /// <param name="pattern">Linear-time matcher of the declared pattern, which only a text that passed the other checks must satisfy; null without a pattern</param>
    /// <param name="c">Violation accumulator of the current boundary</param>
    /// <param name="path">Pointer of the text</param>
    internal static void Text(string? value, int? minimum, int? maximum, bool uuid, Regex? pattern, ReadContext c, Wire.Path path)
    {
        if (value is null) { c.Add(path, "null"); return; }
        int before = c.ViolationCount;
        int count = 0;
        var span = value.AsSpan();
        while (!span.IsEmpty)
        {
            if (Rune.DecodeFromUtf16(span, out _, out int consumed) != System.Buffers.OperationStatus.Done) { c.Add(path, "format"); return; }
            count++; span = span[consumed..];
        }
        if (minimum is int min && count < min) c.Add(path, "minLength");
        if (maximum is int max && count > max) c.Add(path, "maxLength");
        if (uuid && (value.Length != 36 || !Guid.TryParseExact(value, "D", out _))) c.Add(path, "format");
        if (pattern is not null && c.ViolationCount == before && !pattern.IsMatch(value)) c.Add(path, "format");
    }
    /// <summary>Exact range validation</summary>
    /// <param name="text">Validated numeric token</param>
    /// <param name="minimum">Lower boundary spelling, if restricted</param>
    /// <param name="minExclusive">Whether the lower boundary itself is excluded</param>
    /// <param name="maximum">Upper boundary spelling, if restricted</param>
    /// <param name="maxExclusive">Whether the upper boundary itself is excluded</param>
    /// <param name="c">Violation accumulator of the current boundary</param>
    /// <param name="path">Pointer of the number</param>
    internal static void Range(string text, string? minimum, bool minExclusive, string? maximum, bool maxExclusive, ReadContext c, Wire.Path path)
    {
        if (minimum is not null) { int n = Compare(text, minimum); if (n < 0 || n == 0 && minExclusive) c.Add(path, "minimum"); }
        if (maximum is not null) { int n = Compare(text, maximum); if (n > 0 || n == 0 && maxExclusive) c.Add(path, "maximum"); }
    }
    /// <summary>JSON string token of a decoded name</summary>
    /// <param name="text">Valid UTF-16 text</param>
    /// <returns>Quoted and escaped token</returns>
    internal static string Quote(string text)
    {
        using var stream = new MemoryStream();
        StrictUtf8.GetByteCount(text);
        using (var writer = new Utf8JsonWriter(stream, WriterOptions)) writer.WriteStringValue(text);
        return Encoding.UTF8.GetString(stream.GetBuffer(), 0, checked((int)stream.Length));
    }
    /// <summary>Object formed from mapped parameters and the members of a request body object</summary>
    /// <param name="mapped">JSON object of parameters placed outside the body, nested at most the contract's depth limit</param>
    /// <param name="body">JSON body text; empty means an object without members</param>
    /// <param name="placed">Wire names of the placed parameters, which a body member never overrides</param>
    /// <param name="c">Violation accumulator of the current boundary</param>
    /// <param name="maxDepth">Deepest accepted nesting of the body</param>
    /// <returns>Merged JSON object, or null after a recorded violation</returns>
    internal static string? MergeObject(string mapped, string body, IReadOnlyCollection<string> placed, ReadContext c, int maxDepth = JsonDepthLimit)
    {
        try
        {
            Depth(mapped, JsonDepthLimit);
            using var document = Parse(body.Length == 0 ? "{}" : body, maxDepth);
            if (document.RootElement.ValueKind != JsonValueKind.Object) { c.Add("", "type"); return null; }
            var members = new List<string>();
            if (mapped.Length > 2) members.Add(mapped[1..^1]);
            foreach (var property in document.RootElement.EnumerateObject())
            {
                if (!TryName(property, c, "", out var key)) continue;
                if (placed.Contains(key)) c.Unknown("", key);
                else members.Add(Quote(key) + ":" + property.Value.GetRawText());
            }
            return c.IsValid ? "{" + string.Join(",", members) + "}" : null;
        }
        catch (DepthException) { c.Add("", "maxDepth"); return null; }
        catch (JsonException) { c.Add("", "json"); return null; }
    }
    /// <summary>Object formed from mapped parameters and one body value that is itself a member</summary>
    /// <param name="mapped">JSON object of parameters placed outside the body, nested at most the contract's depth limit</param>
    /// <param name="member">Wire name of the member that holds the body value</param>
    /// <param name="body">JSON body text nested at most the contract's depth limit, or null when the request has no body</param>
    /// <param name="c">Violation accumulator of the current boundary</param>
    /// <returns>Merged JSON object, or null after a recorded violation</returns>
    internal static string? MergeMember(string mapped, string member, string? body, ReadContext c)
    {
        try
        {
            Depth(mapped, JsonDepthLimit);
            if (body is null) return mapped;
            using var document = Parse(body, JsonDepthLimit);
            string own = mapped.Length > 2 ? "," + mapped[1..^1] : "";
            return "{" + Quote(member) + ":" + document.RootElement.GetRawText() + own + "}";
        }
        catch (DepthException) { c.Add("", "maxDepth"); return null; }
        catch (JsonException) { c.Add("", "json"); return null; }
    }
}
`;
