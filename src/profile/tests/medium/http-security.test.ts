import { expect, test } from "vite-plus/test";
import { renderProjections } from "../../../projections/render-projections.js";
import { codesFrom, modelFrom } from "./profile-source.fixture.js";

/** Credential schemes and three routes that require, mix and waive them */
const securedSource = `namespace Public;
  /** Browser session */
  @httpApiKeyAuth("cookie", "session")
  model SessionCookie {}
  @httpApiKeyAuth("header", "X-CSRF-Token")
  model CsrfToken {}
  /** Access token */
  @httpBearerAuth
  model Bearer {}
  model Payload { value: string; }
  @outcomes union Results { done: Payload }
  op change(): Results;
  op read(): Results;
  op open(): Results;
  @@publish(change, #["http"]);
  @@publish(read, #["http"]);
  @@publish(open, #["http"]);
  @@httpBinding(change, "POST", "/change");
  @@httpBinding(read, "GET", "/read");
  @@httpBinding(open, "GET", "/open");
  @@httpResult(change, "done", 200, "application/json");
  @@httpResult(read, "done", 200, "application/json");
  @@httpResult(open, "done", 200, "application/json");
  @@httpSecurity(change, CsrfToken, SessionCookie);
  @@httpSecurity(change, Bearer);
  @@httpSecurity(read, Bearer);
  @@httpSecurity(read);`;

/**
 * OpenAPI document rendered from compiled source
 * @param source - Actual TypeSpec declarations
 * @returns Parsed reference projection
 */
async function openApiFrom(source: string): Promise<Record<string, any>> {
  const files = renderProjections(await modelFrom(source));
  const file = files.find((candidate) => candidate.path === "http/openapi.json");
  return JSON.parse(file!.content) as Record<string, any>;
}

test("each declared credential alternative becomes an OpenAPI security requirement", async () => {
  const paths = (await openApiFrom(securedSource)).paths;
  expect(paths["/change"].post.security).toEqual([
    { Bearer: [] },
    { CsrfToken: [], SessionCookie: [] },
  ]);
  expect(paths["/read"].get.security).toEqual([{}, { Bearer: [] }]);
  expect(Object.hasOwn(paths["/open"].get, "security")).toBe(false);
});

test("every named scheme is published once under components", async () => {
  expect((await openApiFrom(securedSource)).components).toEqual({
    securitySchemes: {
      Bearer: { type: "http", scheme: "bearer", description: "Access token" },
      CsrfToken: { type: "apiKey", in: "header", name: "X-CSRF-Token" },
      SessionCookie: {
        type: "apiKey",
        in: "cookie",
        name: "session",
        description: "Browser session",
      },
    },
  });
});

test("scheme models are not payload types", async () => {
  const model = await modelFrom(securedSource);
  expect(model.types.map((type) => type.name)).not.toContain("Bearer");
});

test("a contract without requirements publishes no security components", async () => {
  const document = await openApiFrom(securedSource.replace(/@@httpSecurity\([^)]*\);/g, ""));
  expect(Object.hasOwn(document, "components")).toBe(false);
});

test.each<readonly [string, string, string, string]>([
  [
    "a model without a scheme",
    "model Plain {}",
    "@@httpSecurity(open, Plain);",
    "unknown-http-security-scheme",
  ],
  [
    "a model with two schemes",
    '@httpBearerAuth @httpApiKeyAuth("header", "x-key") model Twice {}',
    "@@httpSecurity(open, Twice);",
    "conflicting-http-security-scheme",
  ],
  [
    "a scheme model with properties",
    "@httpBearerAuth model Carrier { token: string; }",
    "@@httpSecurity(open, Carrier);",
    "invalid-http-security-scheme",
  ],
  [
    "a header name that is not a token",
    '@httpApiKeyAuth("header", "x key") model Spaced {}',
    "@@httpSecurity(open, Spaced);",
    "invalid-http-security-name",
  ],
  [
    "a scheme listed twice in one alternative",
    "",
    "@@httpSecurity(open, Bearer, Bearer);",
    "duplicate-http-security-scheme",
  ],
  [
    "the same alternative twice",
    "",
    "@@httpSecurity(open, Bearer); @@httpSecurity(open, Bearer);",
    "duplicate-http-security-alternative",
  ],
])("%s is rejected", async (_name, declaration, requirement, code) => {
  expect(await codesFrom(`${securedSource}\n${declaration}\n${requirement}`)).toContain(code);
});

test("a requirement without an HTTP publication is rejected", async () => {
  const source = `namespace Public;
    @httpBearerAuth model Bearer {}
    @outcomes union Results { done: void }
    op run(): Results;
    @@publish(run, #["ipc"]);
    @@ipcBinding(run, "run");
    @@ipcResult(run, "done", "done");
    @@httpSecurity(run, Bearer);`;
  expect(await codesFrom(source)).toContain("unpublished-binding");
});
