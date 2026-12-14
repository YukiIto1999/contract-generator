import { expect } from "vite-plus/test";
import { runDriver } from "./csharp-process.js";
import { nativeTest, useContract } from "./csharp-suite.js";
import { generatedDiagnostics } from "./csharp-toolchain.js";

/** Generated contract whose model and variant names are the ones the support code and the BCL also use */
const contract = useContract("tests/fixtures/contracts/names.tsp", "Names", ["NamesDriver.csproj"]);

/** Each wire value with the generated C# type that accepts it */
const cases = [
  {
    type: "Violation",
    payload: '{"code":"R1","severity":"error","message":"breach"}',
    case: "Names.Violation",
  },
  {
    type: "AuditOperator",
    payload: '{"kind":"person","id":"p1"}',
    case: "Names.AuditOperator+Person",
  },
  {
    type: "AuditOperator",
    payload: '{"kind":"system","component":"ocr"}',
    case: "Names.AuditOperator+System",
  },
  {
    type: "AggregateRef",
    payload: '{"kind":"document","id":"d1"}',
    case: "Names.AggregateRef+Document",
  },
  { type: "AggregateRef", payload: '{"kind":"system"}', case: "Names.AggregateRef+System" },
  {
    type: "MatchPolicy",
    payload: '{"kind":"regex","value":{"text":"^a"}}',
    case: "Names.MatchPolicy+Regex",
  },
  {
    type: "MatchPolicy",
    payload: '{"kind":"value","value":{"text":"a"}}',
    case: "Names.MatchPolicy+Literal",
  },
  {
    type: "InboundDocumentOutcome",
    payload:
      '{"kind":"accepted","id":"d1","violations":[{"code":"R1","severity":"warning","message":"late"}]}',
    case: "Names.InboundDocumentOutcome+Accepted",
  },
  {
    type: "InboundDocumentOutcome",
    payload: '{"kind":"duplicate","original":"d0"}',
    case: "Names.InboundDocumentOutcome+Duplicate",
  },
  {
    type: "Handler",
    payload: '{"registeredAt":{"at":"2026-01-01T00:00:00Z"},"id":"h1","state":{"phase":"idle"}}',
    case: "Names.Handler",
  },
  { type: "Result", payload: '{"accepted":{"id":"h1"},"violations":[]}', case: "Names.Result" },
] as const;

nativeTest("builds the generated types and the driver without any compiler diagnostic", () => {
  const build = contract.build("NamesDriver.csproj");
  expect(build.status, build.output).toBe(0);
  expect(generatedDiagnostics(build), build.output).toEqual([]);
});

nativeTest(
  "accepts each wire tag as the contract spells it into the case type its name or friendly name gives",
  async () => {
    const observations = await runDriver(contract.driver("NamesDriver"), cases);
    cases.forEach((entry, index) => {
      expect(observations[index]?.accepted, entry.payload).toBe(true);
      expect(observations[index]?.case, entry.payload).toBe(entry.case);
      expect(JSON.parse(String(observations[index]?.encoded)), entry.payload).toEqual(
        JSON.parse(entry.payload),
      );
    });
  },
);

nativeTest("rejects the friendly name in place of the wire tag", async () => {
  const [observation] = await runDriver(contract.driver("NamesDriver"), [
    { type: "MatchPolicy", payload: '{"kind":"Literal","value":{"text":"a"}}' },
  ]);
  expect(observation?.accepted).toBe(false);
});
