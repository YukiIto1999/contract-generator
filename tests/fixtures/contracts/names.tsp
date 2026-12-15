import "../../../lib/main.tsp";
using ContractGenerator;

/** Contract whose names are the ones the generated support code also uses */
namespace Names;

/** Rule breach that the contract itself reports, named like the support code's own violation */
model Violation {
  /** Stable rule code */
  code: string;

  /** Breach weight */
  severity: "error" | "warning";

  /** Readable explanation */
  message: string;
}

/** Person acting on a record */
model PersonOperator {
  kind: "person";

  /** Person identifier */
  id: string;
}

/** Automated component acting on a record */
model SystemOperator {
  kind: "system";

  /** Component name */
  component: string;
}

/** Who acted on a record */
@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union AuditOperator {
  person: PersonOperator,
  system: SystemOperator,
}

/** Reference to a stored document */
model DocumentRef {
  kind: "document";

  /** Document identifier */
  id: string;
}

/** Reference to the system itself */
model SystemRef {
  kind: "system";
}

/** Aggregate that a record belongs to */
@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union AggregateRef {
  document: DocumentRef,
  system: SystemRef,
}

/** Match of one text */
model TextMatch {
  /** Text to compare */
  text: string;
}

/** How a rule matches its subject; the case of the `value` tag takes another identifier */
@discriminated
union MatchPolicy {
  exact: TextMatch,
  prefix: TextMatch,
  regex: TextMatch,

  @friendlyName("Literal")
  value: TextMatch,
}

/** Newly accepted document */
model AcceptedDocument {
  kind: "accepted";

  /** Assigned document identifier */
  id: string;

  /** Breaches found while accepting */
  violations: Violation[];
}

/** Document already received */
model DuplicateDocument {
  kind: "duplicate";

  /** Identifier of the earlier document */
  original: string;
}

/** Result of receiving one document */
@discriminated(#{ envelope: "none" })
union InboundDocumentOutcome {
  accepted: AcceptedDocument,
  duplicate: DuplicateDocument,
}

/** Stored state of a handler, named like the support code's own state */
model State {
  /** Current phase */
  phase: string;
}

/** Point in time, named like the transport's deadline */
model Instant {
  /** RFC 3339 timestamp */
  at: string;
}

/** Registration request, named like the generated adapter interface */
model Handler {
  /** Registration time */
  registeredAt: Instant;

  /** Handler identifier */
  id: string;

  /** Handler state */
  state: State;
}

/** Registration acknowledgement, named like the support code's accepted value */
model Accepted {
  /** Handler identifier */
  id: string;
}

/** Registration answer, named like the standard result */
model Result {
  /** Acknowledged registration */
  accepted: Accepted;

  /** Breaches found while registering */
  violations: Violation[];
}

/** Rejected registration */
@error
model Refusal {
  /** Breaches that refused the registration */
  violations: Violation[];
}

@outcomes
union RegisterOutcome {
  registered: Result,
  refused: Refusal,
}

/** Register one handler */
op register(...Handler): RegisterOutcome;

@@publish(register, #["http", "ipc"]);
@@httpBinding(register, "POST", "/handlers");
@@httpResult(register, "registered", 200, "application/json");
@@httpResult(register, "refused", 422, "application/json");
@@ipcBinding(register, "register");
@@ipcResult(register, "registered", "registered");
@@ipcResult(register, "refused", "refused");
