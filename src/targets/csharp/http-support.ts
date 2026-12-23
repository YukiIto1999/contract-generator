/** HTTP primitives that both dependency units need, emitted as source into each */
export const httpCommon = String.raw`
/// <summary>Native HTTP binding primitives</summary>
internal static partial class HttpWire
{
    /// <summary>Strict UTF-8 conversion without replacement</summary>
    private static readonly global::System.Text.UTF8Encoding StrictUtf8 = new(false, true);
    /// <summary>Normalized media-type essence</summary>
    /// <param name="value">Header value, or null when the header is absent</param>
    /// <returns>Case-insensitive essence, empty when the header is absent</returns>
    internal static string Essence(string? value) => (value ?? "").Split(';', 2)[0].Trim().ToLowerInvariant();
    /// <summary>Media type within a declared media range</summary>
    /// <param name="essence">Normalized media-type essence</param>
    /// <param name="range">Normalized declared range: an exact type, type/* or */*</param>
    /// <returns>Whether the essence is one type/subtype pair the range covers</returns>
    internal static bool Within(string essence, string range)
    {
        int slash = essence.IndexOf('/');
        if (slash <= 0 || slash == essence.Length - 1 || essence.IndexOf('/', slash + 1) >= 0 || essence.Contains('*')) return false;
        if (range == "*/*") return true;
        return range.EndsWith("/*", global::System.StringComparison.Ordinal)
            ? essence.StartsWith(range[..^1], global::System.StringComparison.Ordinal)
            : essence == range;
    }
    /// <summary>Strict UTF-8 boundary without replacement characters</summary>
    /// <param name="bytes">Native message bytes</param>
    /// <param name="text">Decoded JSON text</param>
    /// <returns>Whether the bytes are valid UTF-8</returns>
    internal static bool Utf8(byte[] bytes, out string text) {
        if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) { text = ""; return false; }
        try { text = StrictUtf8.GetString(bytes); return true; }
        catch (global::System.Text.DecoderFallbackException) { text = ""; return false; }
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
    internal static bool Header(global::System.Net.Http.HttpResponseMessage response, string key, string value) =>
        (response.Headers.TryGetValues(key, out var values) || response.Content.Headers.TryGetValues(key, out values)) && values.Count() == 1 && values.First() == value;
    /// <summary>Path segment that carries a parameter text unchanged</summary>
    /// <param name="text">Parameter text</param>
    /// <param name="segment">Percent-encoded segment</param>
    /// <returns>Whether one segment can carry the text, which excludes the empty text and the dot segments</returns>
    internal static bool PathSegment(string text, out string segment)
    {
        segment = text is "" or "." or ".." ? "" : global::System.Uri.EscapeDataString(text);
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
    internal static bool SameOrigin(global::System.Uri origin, global::System.Uri target) =>
        origin.Scheme == target.Scheme && origin.Host == target.Host && origin.Port == target.Port;
    /// <summary>Attachment filename of a streamed file response</summary>
    /// <param name="response">Native response</param>
    /// <returns>The filename* value, else the unquoted filename, else null</returns>
    internal static string? FileName(global::System.Net.Http.HttpResponseMessage response)
    {
        var disposition = response.Content.Headers.ContentDisposition;
        if (disposition is null) return null;
        if (disposition.FileNameStar is { } star) return star;
        string? plain = disposition.FileName;
        return plain is { Length: >= 2 } && plain[0] == '"' && plain[^1] == '"' ? plain[1..^1] : plain;
    }
    /// <summary>Native exchange whose failure to obtain a response is a communication failure</summary>
    /// <param name="transport">Caller-owned native transport</param>
    /// <param name="request">Constructed request</param>
    /// <param name="cancellationToken">Runtime-owned cancellation notification</param>
    /// <returns>Received response, which the caller disposes, or null when no response could be obtained</returns>
    internal static async global::System.Threading.Tasks.ValueTask<global::System.Net.Http.HttpResponseMessage?> Send(IHttpTransport transport, global::System.Net.Http.HttpRequestMessage request, global::System.Threading.CancellationToken cancellationToken)
    {
        try { return await transport.Send(request, cancellationToken).ConfigureAwait(false); }
        catch (global::System.Exception exception) when (Communication(exception, cancellationToken)) { return null; }
    }
    /// <summary>Complete body of a selected result</summary>
    /// <param name="response">Native response</param>
    /// <param name="cancellationToken">Runtime-owned cancellation notification</param>
    /// <returns>Body bytes, or null when the body could not be read</returns>
    internal static async global::System.Threading.Tasks.ValueTask<byte[]?> Bytes(global::System.Net.Http.HttpResponseMessage response, global::System.Threading.CancellationToken cancellationToken)
    {
        try { return await response.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false); }
        catch (global::System.Exception exception) when (Communication(exception, cancellationToken)) { return null; }
    }
    /// <summary>Unread body of a selected streamed file result</summary>
    /// <param name="response">Native response</param>
    /// <param name="cancellationToken">Runtime-owned cancellation notification</param>
    /// <returns>Body stream, or null when the body could not be opened</returns>
    internal static async global::System.Threading.Tasks.ValueTask<global::System.IO.Stream?> Contents(global::System.Net.Http.HttpResponseMessage response, global::System.Threading.CancellationToken cancellationToken)
    {
        try { return await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false); }
        catch (global::System.Exception exception) when (Communication(exception, cancellationToken)) { return null; }
    }
    /// <summary>Failure of the native exchange itself</summary>
    /// <param name="exception">Exception of the transport or the body read</param>
    /// <param name="cancellationToken">Runtime-owned cancellation notification</param>
    /// <returns>Whether the exception is an HTTP or I/O failure, or a cancellation the runtime did not request</returns>
    private static bool Communication(global::System.Exception exception, global::System.Threading.CancellationToken cancellationToken) =>
        exception is global::System.Net.Http.HttpRequestException or global::System.IO.IOException
        || (exception is global::System.OperationCanceledException && !cancellationToken.IsCancellationRequested);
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
    internal static bool Route(string template, string path, out global::System.Collections.Generic.Dictionary<string, string> values)
    {
        values = new(global::System.StringComparer.Ordinal);
        var expected = template.Split('/'); var actual = path.Split('/');
        if (expected.Length != actual.Length) return false;
        for (int i = 0; i < expected.Length; i++)
        {
            if (expected[i].StartsWith('{') && expected[i].EndsWith('}')) values[expected[i][1..^1]] = global::System.Uri.UnescapeDataString(actual[i]);
            else if (!string.Equals(expected[i], actual[i], global::System.StringComparison.Ordinal)) return false;
        }
        return true;
    }
    /// <summary>Single-valued query parameter extraction</summary>
    /// <param name="uri">Request URI</param>
    /// <param name="key">Wire parameter name</param>
    /// <param name="duplicate">Whether the wire name occurs more than once</param>
    /// <returns>Last present scalar text, or null when absent</returns>
    internal static string? Query(global::System.Uri uri, string key, out bool duplicate)
    {
        duplicate = false; string? found = null;
        foreach (var part in uri.Query.TrimStart('?').Split('&', global::System.StringSplitOptions.RemoveEmptyEntries))
        {
            var pair = part.Split('=', 2);
            if (global::System.Uri.UnescapeDataString(pair[0].Replace('+', ' ')) != key) continue;
            if (found is not null) duplicate = true;
            found = global::System.Uri.UnescapeDataString((pair.Length == 2 ? pair[1] : "").Replace('+', ' '));
        }
        return found;
    }
    /// <summary>Single positioned violation of a request that never reached the codec</summary>
    /// <param name="path">Pointer of the offending value</param>
    /// <param name="rule">Semantic rule that the request broke</param>
    /// <returns>Rejection without unknown-member observations</returns>
    internal static ContractRuntime::ContractFailure Reject(string path, string rule) => new([new(path, rule)], []);
    /// <summary>Request body read that stops at the first write that would pass the declared limit</summary>
    /// <param name="content">Request content, or null for a request without a body</param>
    /// <param name="limit">Largest accepted body in bytes</param>
    /// <param name="cancellationToken">Host cancellation</param>
    /// <returns>Complete body, or null when the declared length or the bytes produced exceed the limit</returns>
    internal static async global::System.Threading.Tasks.Task<byte[]?> Bounded(global::System.Net.Http.HttpContent? content, long limit, global::System.Threading.CancellationToken cancellationToken)
    {
        if (content is null) return [];
        if (content.Headers.ContentLength > limit) return null;
        using var sink = new LimitedSink(limit);
        try { await content.CopyToAsync(sink, cancellationToken).ConfigureAwait(false); }
        catch (BodyLimitExceeded) { return null; }
        return sink.ToArray();
    }
    /// <summary>Abort of a body copy once the content produces more bytes than the limit; not an I/O failure, so HttpContent does not wrap it</summary>
    private sealed class BodyLimitExceeded : global::System.Exception;
    /// <summary>Write-only buffer that refuses the write that would pass the limit, so content is copied incrementally rather than buffered whole first</summary>
    /// <param name="limit">Largest accepted body in bytes</param>
    private sealed class LimitedSink(long limit) : global::System.IO.Stream
    {
        /// <summary>Bytes accepted so far</summary>
        private readonly global::System.IO.MemoryStream buffer = new();
        /// <summary>Accepted bytes</summary>
        /// <returns>Copy of every byte written</returns>
        internal byte[] ToArray() => buffer.ToArray();
        /// <inheritdoc />
        public override bool CanRead => false;
        /// <inheritdoc />
        public override bool CanSeek => false;
        /// <inheritdoc />
        public override bool CanWrite => true;
        /// <inheritdoc />
        public override long Length => buffer.Length;
        /// <inheritdoc />
        public override long Position { get => buffer.Length; set => throw new global::System.NotSupportedException(); }
        /// <inheritdoc />
        public override void Flush() { }
        /// <inheritdoc />
        public override int Read(byte[] destination, int offset, int count) => throw new global::System.NotSupportedException();
        /// <inheritdoc />
        public override long Seek(long offset, global::System.IO.SeekOrigin origin) => throw new global::System.NotSupportedException();
        /// <inheritdoc />
        public override void SetLength(long value) => throw new global::System.NotSupportedException();
        /// <inheritdoc />
        public override void Write(byte[] source, int offset, int count) => Write(new global::System.ReadOnlySpan<byte>(source, offset, count));
        /// <inheritdoc />
        public override void Write(global::System.ReadOnlySpan<byte> source)
        {
            if (buffer.Length + source.Length > limit) throw new BodyLimitExceeded();
            buffer.Write(source);
        }
        /// <inheritdoc />
        public override global::System.Threading.Tasks.Task WriteAsync(byte[] source, int offset, int count, global::System.Threading.CancellationToken cancellationToken)
        {
            Write(new global::System.ReadOnlySpan<byte>(source, offset, count));
            return global::System.Threading.Tasks.Task.CompletedTask;
        }
        /// <inheritdoc />
        public override global::System.Threading.Tasks.ValueTask WriteAsync(global::System.ReadOnlyMemory<byte> source, global::System.Threading.CancellationToken cancellationToken = default)
        {
            Write(source.Span);
            return default;
        }
        /// <inheritdoc />
        protected override void Dispose(bool disposing)
        {
            if (disposing) buffer.Dispose();
            base.Dispose(disposing);
        }
    }
    /// <summary>Attachment disposition that carries a filename</summary>
    /// <param name="fileName">Attachment filename</param>
    /// <returns>Disposition with filename* in UTF-8, plus a quoted filename when the name is printable ASCII without a quote or backslash</returns>
    internal static global::System.Net.Http.Headers.ContentDispositionHeaderValue Attachment(string fileName)
    {
        var disposition = new global::System.Net.Http.Headers.ContentDispositionHeaderValue("attachment");
        bool plain = true;
        foreach (char c in fileName) if (c < ' ' || c > '~' || c == '"' || c == '\\') { plain = false; break; }
        if (plain) disposition.FileName = "\"" + fileName + "\"";
        disposition.FileNameStar = fileName;
        return disposition;
    }
}
`;
