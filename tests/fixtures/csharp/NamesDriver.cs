using System.Text;
using System.Text.Json;
using Names;
using TypeModeling.Domain;
using Names.Runtime;

/// <summary>JSON-lines observations of a contract that takes the names of the generated support code</summary>
internal static class NamesDriver
{
    /// <summary>Standard-input protocol: one request with a type and a JSON payload per line</summary>
    /// <returns>Process success code</returns>
    public static int Main()
    {
        string? line;
        while ((line = Console.ReadLine()) is not null)
        {
            using var request = JsonDocument.Parse(line);
            var root = request.RootElement;
            string payload = root.GetProperty("payload").GetString()!;
            using var stream = new MemoryStream();
            using (var writer = new Utf8JsonWriter(stream))
            {
                writer.WriteStartObject();
                switch (root.GetProperty("type").GetString())
                {
                    case "Violation":
                        Observe(ViolationCodec.Decode(payload, "ipc"), value => ViolationCodec.Encode(value, "ipc"), writer);
                        break;
                    case "AuditOperator":
                        Observe(AuditOperatorCodec.Decode(payload, "ipc"), value => AuditOperatorCodec.Encode(value, "ipc"), writer);
                        break;
                    case "AggregateRef":
                        Observe(AggregateRefCodec.Decode(payload, "ipc"), value => AggregateRefCodec.Encode(value, "ipc"), writer);
                        break;
                    case "MatchPolicy":
                        Observe(MatchPolicyCodec.Decode(payload, "ipc"), value => MatchPolicyCodec.Encode(value, "ipc"), writer);
                        break;
                    case "InboundDocumentOutcome":
                        Observe(InboundDocumentOutcomeCodec.Decode(payload, "ipc"), value => InboundDocumentOutcomeCodec.Encode(value, "ipc"), writer);
                        break;
                    case "Handler":
                        Observe(HandlerCodec.Decode(payload, "ipc"), value => HandlerCodec.Encode(value, "ipc"), writer);
                        break;
                    case "Result":
                        Observe(ResultCodec.Decode(payload, "ipc"), value => ResultCodec.Encode(value, "ipc"), writer);
                        break;
                    default:
                        throw new InvalidOperationException("Unknown fixture boundary");
                }
                writer.WriteEndObject();
            }
            Console.WriteLine(Encoding.UTF8.GetString(stream.ToArray()));
        }
        return 0;
    }

    /// <summary>Generated Result observation with the generated case type of the accepted value</summary>
    /// <typeparam name="T">Generated representation</typeparam>
    /// <param name="result">Actual generated boundary result</param>
    /// <param name="encode">Actual generated output codec</param>
    /// <param name="writer">JSON observation output</param>
    private static void Observe<T>(Result<Accepted<T>, ContractFailure> result, Func<T, Result<string, ContractFailure>> encode, Utf8JsonWriter writer)
        where T : notnull
    {
        if (!result.IsFailed(out var rejected, out var accepted))
        {
            writer.WriteBoolean("accepted", true);
            writer.WriteString("case", accepted.Value.GetType().FullName);
            var encoded = encode(accepted.Value);
            if (encoded.IsFailed(out _, out var json)) throw new InvalidOperationException("Accepted generated value failed output guard");
            writer.WriteString("encoded", json);
            return;
        }
        writer.WriteBoolean("accepted", false);
        writer.WriteStartArray("violations");
        foreach (Names.Runtime.Violation violation in rejected.Failure.Violations)
        {
            writer.WriteStartObject(); writer.WriteString("path", violation.Path); writer.WriteString("rule", violation.Rule); writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }
}
