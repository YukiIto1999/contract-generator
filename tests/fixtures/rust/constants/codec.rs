//! Generated constants and enumeration member lists of the catalog contract, encoded through the public codecs
use serde_json::{Value, json};
use types::Binding;

/// Parsed wire JSON of one encoded value
fn wire(encoded: String) -> Value {
    serde_json::from_str(&encoded).expect("generated encoding is JSON")
}

/// Wire JSON of every member of an enumeration in list order
macro_rules! members {
    ($type:path, $encode:path, $binding:expr) => {
        <$type>::MEMBERS.iter().map(|member| wire($encode(member, $binding))).collect::<Vec<_>>()
    };
}

/// One observation: the constants and member lists, whatever the payload
pub fn observe(name: &str, _source: &str, binding: Binding) -> Value {
    assert_eq!(name, "constants", "unknown fixture type");
    let family = |value: types::EngineFamilyDeclaration| wire(types::encode_engine_family_declaration(&value, binding));
    json!({
        "constants": {
            "GenerateContentEngineFamily": family(types::EngineFamilyDeclaration::generate_content_engine_family()),
            "ChatCompletionsEngineFamily": family(types::EngineFamilyDeclaration::chat_completions_engine_family()),
            "OnnxRecognizerEngineFamily": family(types::EngineFamilyDeclaration::onnx_recognizer_engine_family()),
        },
        "members": {
            "ProfileKind": members!(types::ProfileKind, types::encode_profile_kind, binding),
            "EngineFamily": members!(types::EngineFamily, types::encode_engine_family, binding),
            "FamilyInput": members!(types::FamilyInput, types::encode_family_input, binding),
            "StagePosition": members!(types::StagePosition, types::encode_stage_position, binding),
        },
    })
}
