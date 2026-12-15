import assert from "node:assert/strict";
import * as C from "./contract.js";
import { runChecks, type Check } from "./check.js";

/**
 * Accepted value of a public decode
 * @param codec - Generated codec
 * @param text - Complete JSON document
 * @returns Accepted value
 * @throws {@link Error} A document that the codec rejects
 */
function accept<T>(codec: C.Codec<T>, text: string): T {
  const decoded = codec.decode(text);
  if (decoded.isErr()) throw new Error(JSON.stringify(decoded.error));
  return decoded.value.value;
}

/**
 * Wire value after a public decode followed by a public encode
 * @param codec - Generated codec
 * @param text - Complete JSON document
 * @returns Parsed JSON of the encoded value
 * @throws {@link Error} A document that the codec rejects
 */
function roundTrip<T>(codec: C.Codec<T>, text: string): unknown {
  const encoded = codec.encode(accept(codec, text));
  if (encoded.isErr()) throw new Error(JSON.stringify(encoded.error));
  return JSON.parse(encoded.value);
}

/**
 * Guarantees about contract declarations that take the names of the generated support code
 * @returns Named checks without I/O
 */
function namesChecks(): readonly Check[] {
  return [
    [
      "contract-violation-keeps-its-name-beside-the-support-violation",
      () => {
        const text = '{"code":"R1","severity":"error","message":"breach"}';
        const violation: C.Violation = accept(C.Violation, text);
        assert.equal(violation.code, "R1");
        assert.deepEqual(roundTrip(C.Violation, text), JSON.parse(text));
        const rejected = C.Violation.decode('{"code":"R1","severity":"fatal","message":"breach"}');
        assert.ok(rejected.isErr());
        const support: readonly C.$Violation[] = rejected.error.violations;
        assert.ok(support.every((entry) => typeof entry.rule === "string"));
      },
    ],
    [
      "contract-result-accepted-state-and-handler-keep-their-names",
      () => {
        const result =
          '{"accepted":{"id":"h1"},"violations":[{"code":"R1","severity":"warning","message":"late"}]}';
        const decoded: C.Result = accept(C.Result, result);
        const accepted: C.Accepted = decoded.accepted;
        assert.equal(accepted.id, "h1");
        assert.deepEqual(roundTrip(C.Result, result), JSON.parse(result));
        const handler =
          '{"registeredAt":{"at":"2026-01-01T00:00:00Z"},"id":"h1","state":{"phase":"idle"}}';
        const state: C.State = accept(C.Handler, handler).state;
        assert.equal(state.phase, "idle");
        assert.deepEqual(roundTrip(C.Handler, handler), JSON.parse(handler));
      },
    ],
    [
      "union-cases-keep-their-wire-tags",
      () => {
        for (const [codec, text] of [
          [C.AuditOperator, '{"kind":"person","id":"p1"}'],
          [C.AuditOperator, '{"kind":"system","component":"ocr"}'],
          [C.AggregateRef, '{"kind":"document","id":"d1"}'],
          [C.AggregateRef, '{"kind":"system"}'],
          [C.MatchPolicy, '{"kind":"regex","value":{"text":"^a"}}'],
          [C.MatchPolicy, '{"kind":"value","value":{"text":"a"}}'],
          [
            C.InboundDocumentOutcome,
            '{"kind":"accepted","id":"d1","violations":[{"code":"R1","severity":"warning","message":"late"}]}',
          ],
          [C.InboundDocumentOutcome, '{"kind":"duplicate","original":"d0"}'],
        ] as const)
          assert.deepEqual(roundTrip<unknown>(codec, text), JSON.parse(text), text);
      },
    ],
    [
      "friendly-name-is-no-wire-tag",
      () => {
        assert.ok(C.MatchPolicy.decode('{"kind":"Literal","value":{"text":"a"}}').isErr());
      },
    ],
  ];
}

await runChecks(namesChecks(), (line) => process.stdout.write(line + "\n"));
