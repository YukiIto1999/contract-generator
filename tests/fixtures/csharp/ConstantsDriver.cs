using System.Collections.Immutable;
using System.Text.Json.Nodes;
using Catalog;
using Catalog.Runtime;
using TypeModeling.Domain;

/// <summary>One JSON observation of the generated constants and enumeration member lists of the catalog contract</summary>
internal static class ConstantsDriver
{
    /// <summary>Encoded constants and member lists on one line</summary>
    /// <returns>Process success code</returns>
    public static int Main()
    {
        var observation = new JsonObject
        {
            ["constants"] = new JsonObject
            {
                ["GenerateContentEngineFamily"] = Family(ContractConstants.GenerateContentEngineFamily),
                ["ChatCompletionsEngineFamily"] = Family(ContractConstants.ChatCompletionsEngineFamily),
                ["OnnxRecognizerEngineFamily"] = Family(ContractConstants.OnnxRecognizerEngineFamily),
            },
            ["members"] = new JsonObject
            {
                ["ProfileKind"] = Members(ProfileKindCodec.Members, value => ProfileKindCodec.Encode(value, "ipc")),
                ["EngineFamily"] = Members(EngineFamilyCodec.Members, value => EngineFamilyCodec.Encode(value, "ipc")),
                ["FamilyInput"] = Members(FamilyInputCodec.Members, value => FamilyInputCodec.Encode(value, "ipc")),
                ["StagePosition"] = Members(StagePositionCodec.Members, value => StagePositionCodec.Encode(value, "ipc")),
            },
        };
        Console.WriteLine(observation.ToJsonString());
        return 0;
    }

    /// <summary>Wire JSON of a family declaration through its generated codec</summary>
    /// <param name="value">Generated constant</param>
    /// <returns>Parsed JSON document</returns>
    private static JsonNode? Family(EngineFamilyDeclaration value) => Wire(EngineFamilyDeclarationCodec.Encode(value, "ipc"));

    /// <summary>Wire JSON of every member of an enumeration in list order</summary>
    /// <typeparam name="T">Generated representation</typeparam>
    /// <param name="members">Generated member list</param>
    /// <param name="encode">Generated codec encoding</param>
    /// <returns>JSON array</returns>
    private static JsonArray Members<T>(ImmutableArray<T> members, Func<T, Result<string, ContractFailure>> encode) =>
        new([.. members.Select(member => Wire(encode(member)))]);

    /// <summary>Parsed output of a generated encoding that must succeed</summary>
    /// <param name="encoded">Generated encoding result</param>
    /// <returns>Parsed JSON document</returns>
    private static JsonNode? Wire(Result<string, ContractFailure> encoded)
    {
        if (encoded.IsFailed(out _, out var json)) throw new InvalidOperationException("A generated constant failed its output guard");
        return JsonNode.Parse(json);
    }
}
