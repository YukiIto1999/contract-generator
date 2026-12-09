import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import * as C from "./contract.js";
import type { Check } from "./check.js";
import {
  createFetchTransport,
  createHttpClient,
  createIpcClient,
  type HttpTransport,
} from "./client.js";
import { accepted, processTransport, type Values } from "./consumer-fixture.js";

/**
 * Loopback server and its release
 * @param handler - Request listener
 * @returns Listening server, origin and deterministic close
 */
async function listen(
  handler: Parameters<typeof createServer>[1],
): Promise<{ readonly baseUrl: string; close(): Promise<void> }> {
  const server: Server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing peer address");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

/**
 * One occurrence that a check waits for
 * @returns The promise of the occurrence and the call that raises it
 */
function occurrence(): readonly [happened: Promise<void>, occur: () => void] {
  let occur = (): void => {};
  const happened = new Promise<void>((resolve) => {
    occur = resolve;
  });
  return [happened, occur];
}

/**
 * Bundled Fetch transport over the platform fetch that reports when the generated client starts reading a response body
 * @param reading - Raised once the body read of a response has begun
 * @returns Transport that otherwise behaves as the bundled one
 */
function observingTransport(reading: () => void): HttpTransport {
  const real = createFetchTransport(fetch);
  return {
    request: real.request,
    readBody: (response, context) => {
      const read = real.readBody(response, context);
      reading();
      return read;
    },
  };
}

/**
 * Cancellation of a call while the peer holds the exchange open
 * The abort is raised only after the peer has the complete request and, for the body phase, after the transport began reading the body, so no cancellation can precede the phase under test
 * @param fixture - Accepted values
 * @param reason - Host-chosen abort reason
 * @param phase - The peer never answers, or answers its headers and then stalls inside the body
 * @param viaTimer - Abort from a timer callback, as a deadline signal does
 * @returns Completion after the call rejected with the reason itself
 */
async function cancelHeld(
  fixture: Values,
  reason: unknown,
  phase: "request" | "body",
  viaTimer = false,
): Promise<void> {
  const [received, receive] = occurrence();
  const [reading, beginReading] = occurrence();
  const held = await listen((incoming, response) => {
    incoming.resume();
    incoming.once("end", () => {
      receive();
      if (phase === "request") return;
      response.writeHead(201, { "content-type": "application/json", "content-length": "1000" });
      response.write('{"value":');
    });
  });
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let outcome: Promise<unknown> = Promise.resolve();
  try {
    const client = createHttpClient({
      baseUrl: held.baseUrl,
      transport: observingTransport(beginReading),
    });
    const result = client.submit(fixture.input)(
      undefined,
      controller.signal,
      Date.now() + 10000,
    ).promise;
    const rejected = assert.rejects(result, (error) => error === reason);
    outcome = rejected.then(
      () => undefined,
      (failure: unknown) => failure,
    );
    await Promise.race([received, outcome]);
    if (phase === "body") await Promise.race([reading, outcome]);
    if (viaTimer) timer = setTimeout(() => controller.abort(reason), 0);
    else controller.abort(reason);
    const failure = await outcome;
    if (failure !== undefined) throw failure;
  } finally {
    clearTimeout(timer);
    controller.abort(reason);
    await held.close();
    await outcome;
  }
}

/** Request that reached a recording server */
interface Received {
  readonly url: string | undefined;
  readonly body: string;
}

/**
 * Loopback server that records every complete request before answering it
 * @param answer - Writes the response to the request of the given path
 * @returns Origin, the requests received so far and deterministic close
 */
async function recording(
  answer: (url: string | undefined, response: ServerResponse) => void,
): Promise<{
  readonly baseUrl: string;
  readonly received: readonly Received[];
  close(): Promise<void>;
}> {
  const received: Received[] = [];
  const server = await listen((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({ url: request.url, body: Buffer.concat(chunks).toString() });
      answer(request.url, response);
    });
  });
  return { baseUrl: server.baseUrl, received, close: () => server.close() };
}

/**
 * Declared created result of the submit operation
 * @param response - Response to write
 */
function created(response: ServerResponse): void {
  response.writeHead(201, { "content-type": "application/json" });
  response.end('{"value":"3"}');
}

/**
 * Redirect answer
 * @param response - Response to write
 * @param status - Redirect status
 * @param location - Location header value
 */
function redirect(response: ServerResponse, status: number, location: string): void {
  response.writeHead(status, { location });
  response.end();
}

/**
 * Submit call that must end as a contract defect because the answer is an undeclared redirect
 * @param fixture - Accepted values
 * @param baseUrl - Origin the call is configured for
 * @returns Rejection of the awaited call, absent when the call returned a result
 */
async function submitRejection(fixture: Values, baseUrl: string): Promise<unknown> {
  const client = createHttpClient({ baseUrl, transport: createFetchTransport(fetch) });
  return await client
    .submit(fixture.input)(undefined, new AbortController().signal, Infinity)
    .promise.then(
      () => undefined,
      (error: unknown) => error,
    );
}

/** Redirect statuses that the Fetch standard follows by default */
const followedStatuses = [301, 302, 303, 307, 308] as const;

/**
 * Connection-level guarantees over real sockets and a separate process
 * @param fixture - Accepted values
 * @returns Named checks
 */
export function networkChecks(fixture: Values): readonly Check[] {
  const signal = new AbortController().signal;
  return [
    [
      "http-body-truncated-by-the-peer-is-a-communication-failure",
      async () => {
        const truncated = await listen((_request, response) => {
          response.writeHead(201, { "content-type": "application/json", "content-length": "1000" });
          response.write('{"value":');
          setImmediate(() => response.destroy());
        });
        try {
          const client = createHttpClient({
            baseUrl: truncated.baseUrl,
            transport: createFetchTransport(fetch),
          });
          const result = await client.submit(fixture.input)(undefined, signal, Infinity);
          assert.equal(
            result.isErr() && "kind" in result.error && result.error.kind,
            "communication",
          );
        } finally {
          await truncated.close();
        }
      },
    ],
    [
      "http-cross-origin-redirect-never-reaches-the-other-origin",
      async () => {
        for (const status of followedStatuses) {
          const target = await recording((_url, response) => created(response));
          const source = await recording((_url, response) =>
            redirect(response, status, `${target.baseUrl}/leak`),
          );
          try {
            const rejection = await submitRejection(fixture, source.baseUrl);
            assert.deepEqual(target.received, [], `status ${status} reached the other origin`);
            assert.equal(source.received.length, 1, `status ${status}`);
            assert.notEqual(source.received[0]?.body, "", `status ${status} carried a body`);
            assert.ok(rejection instanceof C.ContractDefect, `status ${status}`);
          } finally {
            await source.close();
            await target.close();
          }
        }
      },
    ],
    [
      "http-same-origin-redirect-is-not-followed-and-is-a-contract-defect",
      async () => {
        for (const status of followedStatuses) {
          const origin = await recording((url, response) =>
            url === "/elsewhere" ? created(response) : redirect(response, status, "/elsewhere"),
          );
          try {
            const rejection = await submitRejection(fixture, origin.baseUrl);
            assert.deepEqual(
              origin.received.map((request) => request.url),
              ["/submit"],
              `status ${status} was followed`,
            );
            assert.ok(rejection instanceof C.ContractDefect, `status ${status}`);
          } finally {
            await origin.close();
          }
        }
      },
    ],
    [
      "http-abort-error-cancellation-rejects-with-the-host-reason",
      () => cancelHeld(fixture, new DOMException("host termination", "AbortError"), "request"),
    ],
    [
      "http-timeout-error-cancellation-rejects-with-the-host-reason",
      () =>
        cancelHeld(fixture, new DOMException("host termination", "TimeoutError"), "request", true),
    ],
    [
      "http-type-error-reason-cancellation-rejects-with-the-host-reason",
      () => cancelHeld(fixture, new TypeError("host termination"), "request"),
    ],
    [
      "http-body-read-cancellation-rejects-with-the-host-reason",
      () => cancelHeld(fixture, new DOMException("host termination", "AbortError"), "body"),
    ],
    [
      "http-body-read-type-error-reason-cancellation-rejects-with-the-host-reason",
      () => cancelHeld(fixture, new TypeError("host termination"), "body"),
    ],
    [
      "http-connection-refused-is-a-communication-failure",
      async () => {
        const closed = await listen(() => {});
        await closed.close();
        const client = createHttpClient({
          baseUrl: closed.baseUrl,
          transport: createFetchTransport(fetch),
        });
        const result = await client.submit(fixture.input)(undefined, signal, Infinity);
        assert.equal(
          result.isErr() && "kind" in result.error && result.error.kind,
          "communication",
        );
      },
    ],
    [
      "ipc-separate-process-applies-the-default-and-explicit-limits",
      async () => {
        const peer = processTransport();
        try {
          let calls = 0;
          const client = createIpcClient({
            transport: {
              request(command, parametersJson, context) {
                calls++;
                return peer.transport.request(command, parametersJson, context);
              },
            },
          });
          const forged = {
            input: { ...fixture.value, requestId: "not-a-uuid" },
            secret: { private: "never retain" },
          } as unknown as C.SubmitInput;
          await assert.rejects(
            async () => await client.submit(forged)(undefined, signal, Infinity),
            C.ContractDefect,
          );
          assert.equal(calls, 0);
          const defaulted = await client.submit(fixture.input)(undefined, signal, 77777);
          assert.equal(
            defaulted.isOk() && defaulted.value.case !== "Completed" && defaulted.value.value.value,
            "3",
          );
          const explicit = await client.submit(fixture.explicitInput)(undefined, signal, 88888);
          assert.equal(
            explicit.isOk() && explicit.value.case !== "Completed" && explicit.value.value.value,
            "2",
          );
        } finally {
          await peer.close();
        }
      },
    ],
    [
      "ipc-separate-process-returns-empty-bytes",
      async () => {
        const peer = processTransport();
        try {
          const downloaded = await createIpcClient({ transport: peer.transport }).download(
            accepted(C.DownloadInput.create({})),
          )(undefined, signal, Infinity);
          assert.equal(downloaded.isOk() && downloaded.value.value.length, 0);
        } finally {
          await peer.close();
        }
      },
    ],
  ];
}
