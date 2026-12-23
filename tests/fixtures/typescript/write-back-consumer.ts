import assert from "node:assert/strict";
import { runChecks, type Check } from "./check.js";
import {
  createFetchTransport,
  createHttpClient,
  type HttpTransport,
  type UnknownMembersRecorder,
} from "./client.js";
import type { Result } from "ts-results-es";
import * as C from "./contract.js";

/** Whole call of the host recorder */
interface Observation {
  /** Operation the recorder received */
  readonly operation: string;
  /** Diagnostics the recorder received */
  readonly diagnostics: readonly C.Diagnostic[];
}

/** Host options whose origin, transport and recorder are prototype accessors, which a copy by object spread loses */
class HostOptions {
  /** Server exchange */
  readonly #fetcher: typeof fetch;
  /** Recorder calls in order */
  readonly #recorded: Observation[];

  /**
   * Options over one server
   * @param fetcher - Server exchange
   * @param recorded - Recorder calls in order
   */
  constructor(fetcher: typeof fetch, recorded: Observation[]) {
    this.#fetcher = fetcher;
    this.#recorded = recorded;
  }

  /** @returns Service origin */
  get baseUrl(): string {
    return "http://server.invalid";
  }

  /** @returns Fetch transport over the server exchange */
  get transport(): HttpTransport {
    return createFetchTransport(this.#fetcher);
  }

  /** @returns Recorder keeping every call whole */
  get onUnknownMembers(): UnknownMembersRecorder {
    return (operation, diagnostics) => this.#recorded.push({ operation, diagnostics });
  }
}

/**
 * Client whose server answers every request with one fixed profile body
 * @param body - JSON text of the profile the server returns
 * @returns Client, the method and path of every request that reached the server, and every recorder call
 */
function session(body: string) {
  const sent: string[] = [];
  const recorded: Observation[] = [];
  const fetcher: typeof fetch = async (request) => {
    const received = request instanceof Request ? request : new Request(request);
    sent.push(`${received.method} ${new URL(received.url).pathname}`);
    return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const client = createHttpClient(new HostOptions(fetcher, recorded));
  return { client, sent, recorded };
}

/** Caller-owned cancellation that never fires */
const signal = new AbortController().signal;

/**
 * Value of a generated acceptance the check expects to pass
 * @param result - Generated public acceptance
 * @returns Accepted value
 */
function accepted<T>(result: Result<C.Accepted<T>, C.BoundaryRejection>): T {
  if (result.isErr()) throw new Error(JSON.stringify(result.error));
  return result.value.value;
}

/** Input of the profile read */
const read = (): C.GetProfileInput => accepted(C.GetProfileInput.create({}));

/** Input of the profile write-back */
const save = (): C.SaveProfileInput =>
  accepted(C.SaveProfileInput.create({ profile: accepted(C.Profile.create({ label: "b" })) }));

const checks: readonly Check[] = [
  [
    "write-back-is-sent-when-its-source-carried-only-known-members",
    async () => {
      const { client, sent, recorded } = session('{"label":"a"}');
      assert.ok((await client.getProfile(read())(undefined, signal, Infinity)).isOk());
      const saved = await client.saveProfile(save())(undefined, signal, Infinity);
      assert.ok(saved.isOk());
      assert.deepEqual(sent, ["GET /profile", "POST /profile"]);
      assert.deepEqual(recorded, []);
    },
  ],
  [
    "unknown-members-of-an-accepted-result-are-recorded-without-their-values",
    async () => {
      const { client, recorded } = session('{"label":"a","owner":{"name":"o","added":"secret"}}');
      assert.ok((await client.getProfile(read())(undefined, signal, Infinity)).isOk());
      assert.deepEqual(recorded, [
        { operation: "getProfile", diagnostics: [{ path: "/owner", key: "added" }] },
      ]);
    },
  ],
  [
    "write-back-is-refused-unsent-after-its-source-carried-an-unknown-member",
    async () => {
      const { client, sent } = session('{"label":"a","added":1}');
      assert.ok((await client.getProfile(read())(undefined, signal, Infinity)).isOk());
      const saved = await client.saveProfile(save())(undefined, signal, Infinity);
      assert.deepEqual(saved.isErr() ? saved.error : saved.value, {
        kind: "writeBackRefused",
        sources: ["getProfile"],
      });
      assert.deepEqual(sent, ["GET /profile"]);
    },
  ],
  [
    "aborted-write-back-observes-the-cancellation-rather-than-the-refusal",
    async () => {
      const { client, sent } = session('{"label":"a","added":1}');
      assert.ok((await client.getProfile(read())(undefined, signal, Infinity)).isOk());
      const reason = new Error("host stop");
      const aborted = new AbortController();
      aborted.abort(reason);
      await assert.rejects(
        async () => await client.saveProfile(save())(undefined, aborted.signal, Infinity),
        (cause) => cause === reason,
      );
      assert.deepEqual(sent, ["GET /profile"]);
    },
  ],
];

await runChecks(checks, (line) => process.stdout.write(line + "\n"));
