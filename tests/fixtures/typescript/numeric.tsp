import "../../../lib/main.tsp";
using ContractGenerator;
namespace Numeric;

@preserveLexical
scalar ExactAmount extends decimal;
@@bindingEncoding(ExactAmount, "http", "string");
@@bindingEncoding(ExactAmount, "ipc", "json");

@preserveLexical
scalar ExactInteger extends integer;

@preserveLexical
scalar ExactOffset extends offsetDateTime;

scalar UnixInstant extends utcDateTime;
@@bindingEncoding(UnixInstant, "http", "unixTimestamp");
@@bindingEncoding(UnixInstant, "ipc", "rfc3339");

@preserveLexical
scalar LexicalUnix extends utcDateTime;
@@bindingEncoding(LexicalUnix, "http", "unixTimestamp");
@@bindingEncoding(LexicalUnix, "ipc", "rfc3339");

@distinct
scalar CustomerRole extends string;
@minLength(1)
scalar NonemptyCustomer extends CustomerRole;
@distinct
scalar OtherCustomer extends string;

model Numbers {
  wide: int64;
  unsigned: uint64;
  integer: ExactInteger;
  amount: ExactAmount;
  instant: ExactOffset;
  epoch: UnixInstant;
  lexicalEpoch: LexicalUnix;
}

model Payload { value: string; }
@error model Refused { reason: "blocked"; }
@outcomes union Results { first: Payload, second: Payload, nil: null, done: void, refused: Refused }
op choose(): Results;
@@publish(choose, #["http", "ipc"]);
@@httpBinding(choose, "GET", "/choose");
@@httpResult(choose, "first", 201, "application/json", #{`x-case`: "first"});
@@httpResult(choose, "second", 201, "application/json", #{`x-case`: "second"});
@@httpResult(choose, "nil", 202, "application/json");
@@httpResult(choose, "done", 204);
@@httpResult(choose, "refused", 503, "application/json");
@@ipcBinding(choose, "choose");
@@ipcResult(choose, "first", "first");
@@ipcResult(choose, "second", "second");
@@ipcResult(choose, "nil", "nil");
@@ipcResult(choose, "done", "done");
@@ipcResult(choose, "refused", "refused");

@outcomes union Routed { matched: Payload }
op route(pathId: string, token: string, @providerDefault("default") search?: string, input?: Payload | null): Routed;
@@publish(route, #["http"]);
@@httpBinding(route, "POST", "/route/{id}", "input");
@@httpParameter(route, "pathId", "path", "id");
@@httpParameter(route, "token", "header", "X-Token");
@@httpParameter(route, "search", "query", "q");
@@httpResult(route, "matched", 200, "application/json");

@outcomes union Uploaded { stored: Payload }
op upload(binary: bytes): Uploaded;
@@publish(upload, #["http"]);
@@httpBinding(upload, "POST", "/upload", "binary");
@@httpResult(upload, "stored", 200, "application/json");

@filePart
model Attachment {
  contentType: string;
  filename?: string;
  contents: bytes;
}

@outcomes union Filed { filed: Payload }
@httpResult("filed", 200, "application/json")
op form(token: string, title: string, count: int32, labels: string[], cover: Attachment, pages: Attachment[]): Filed;
@@publish(form, #["http"]);
@@httpBinding(form, "POST", "/form", "*");
@@httpParameter(form, "token", "header", "X-Token");
@@httpMultipart(form, #{ title: 16, pages: 32 });

@outcomes union Downloaded { file: StreamedFile, missing: void }
op download(name: string, size: int32): Downloaded;
@@publish(download, #["http"]);
@@httpBinding(download, "GET", "/download/{name}");
@@httpParameter(download, "name", "path", "name");
@@httpParameter(download, "size", "query", "size");
@@httpResult(download, "file", 200, "application/*");
@@httpResult(download, "missing", 204);

model Codec { value: string; }
model ChooseSuccess { value: string; }

@outcomes union ImageOutcomes { loaded: bytes }
op image(): ImageOutcomes;
@@publish(image, #["http"]);
@@httpBinding(image, "GET", "/image");
@@httpResult(image, "loaded", 200, "image/png");

@outcomes union Relayed { relayed: Payload }
op relay(pathId: string, token: string, note: string): Relayed;
@@publish(relay, #["http"]);
@@httpBinding(relay, "POST", "/relay/{id}");
@@httpParameter(relay, "pathId", "path", "id");
@@httpParameter(relay, "token", "header", "X-Token");
@@httpResult(relay, "relayed", 200, "application/json");

@outcomes union Archived { archived: Payload }
op archive(tenant: string, item: string, token: string): Archived;
@@publish(archive, #["http"]);
@@httpBinding(archive, "GET", "/{tenant}/{item}/archive", "-");
@@httpParameter(archive, "tenant", "path", "tenant");
@@httpParameter(archive, "item", "path", "item");
@@httpParameter(archive, "token", "header", "X-Token");
@@httpResult(archive, "archived", 200, "application/json");

@outcomes union InlineOutcomes { loaded: bytes }
op inline(): InlineOutcomes;
@@publish(inline, #["http"]);
@@httpBinding(inline, "GET", "/inline");
@@httpResult(inline, "loaded", 200, "application/json");

@format("uuid")
scalar RunId extends string;
@pattern("^[A-Z]{3}$")
scalar Scope extends string;

@outcomes union RunViewed { viewed: Payload }
op fetchRun(id: RunId): RunViewed;
@@publish(fetchRun, #["http"]);
@@httpBinding(fetchRun, "GET", "/runs/{id}", "-");
@@httpParameter(fetchRun, "id", "path", "id");
@@httpResult(fetchRun, "viewed", 200, "application/json");

op summary(): RunViewed;
@@publish(summary, #["http"]);
@@httpBinding(summary, "GET", "/runs/summary", "-");
@@httpResult(summary, "viewed", 200, "application/json");

op scopeView(scope: Scope, view: string): RunViewed;
@@publish(scopeView, #["http"]);
@@httpBinding(scopeView, "GET", "/{scope}/{view}", "-");
@@httpParameter(scopeView, "scope", "path", "scope");
@@httpParameter(scopeView, "view", "path", "view");
@@httpResult(scopeView, "viewed", 200, "application/json");
