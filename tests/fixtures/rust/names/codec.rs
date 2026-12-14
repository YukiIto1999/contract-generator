//! Public codec observations of the names contract: its declarations keep their contract names at the crate root
use serde_json::{Value, json};
use types::Binding;

/// Decode through the public codec, then encode the accepted value and name its case
macro_rules! observation {
    ($decode:path, $encode:path, $case:expr, $source:expr, $binding:expr) => {
        match $decode($source, $binding) {
            Ok(accepted) => json!({"accepted": true, "case": $case(&accepted.value), "encoded": $encode(&accepted.value, $binding), "diagnostics": accepted.diagnostics, "violations": []}),
            Err(failure) => json!({"accepted": false, "diagnostics": failure.diagnostics, "violations": failure.violations}),
        }
    };
}

/// Full path of a record's declaration, which tells the contract's own type from the runtime's
fn record<T>(_: &T) -> &'static str {
    std::any::type_name::<T>()
}

/// Case name of an audit operator
fn audit_operator(value: &types::AuditOperator) -> &'static str {
    match value.as_case() {
        types::AuditOperatorCase::Person(_) => "Person",
        types::AuditOperatorCase::System(_) => "System",
    }
}

/// Case name of an aggregate reference
fn aggregate_ref(value: &types::AggregateRef) -> &'static str {
    match value.as_case() {
        types::AggregateRefCase::Document(_) => "Document",
        types::AggregateRefCase::System(_) => "System",
    }
}

/// Case name of a match policy, whose `value` tag takes the friendly name
fn match_policy(value: &types::MatchPolicy) -> &'static str {
    match value.as_case() {
        types::MatchPolicyCase::Exact(_) => "Exact",
        types::MatchPolicyCase::Prefix(_) => "Prefix",
        types::MatchPolicyCase::Regex(_) => "Regex",
        types::MatchPolicyCase::Literal(_) => "Literal",
    }
}

/// Case name of an inbound document outcome
fn inbound_document_outcome(value: &types::InboundDocumentOutcome) -> &'static str {
    match value.as_case() {
        types::InboundDocumentOutcomeCase::Accepted(_) => "Accepted",
        types::InboundDocumentOutcomeCase::Duplicate(_) => "Duplicate",
    }
}

/// One public generated-codec observation
pub fn observe(name: &str, source: &str, binding: Binding) -> Value {
    match name {
        "Violation" => observation!(types::decode_violation, types::encode_violation, record::<types::Violation>, source, binding),
        "AuditOperator" => observation!(types::decode_audit_operator, types::encode_audit_operator, audit_operator, source, binding),
        "AggregateRef" => observation!(types::decode_aggregate_ref, types::encode_aggregate_ref, aggregate_ref, source, binding),
        "MatchPolicy" => observation!(types::decode_match_policy, types::encode_match_policy, match_policy, source, binding),
        "InboundDocumentOutcome" => observation!(types::decode_inbound_document_outcome, types::encode_inbound_document_outcome, inbound_document_outcome, source, binding),
        "Handler" => observation!(types::decode_handler, types::encode_handler, record::<types::Handler>, source, binding),
        "Result" => observation!(types::decode_result, types::encode_result, record::<types::Result>, source, binding),
        _ => panic!("unknown fixture type"),
    }
}
