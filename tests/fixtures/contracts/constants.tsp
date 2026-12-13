import "../../../lib/main.tsp";
using ContractGenerator;
namespace Catalog;

/** Kind of a model profile */
enum ProfileKind {
  localLlm: "local_llm",
  cloudLlm: "cloud_llm",
}

/** Wire family that an engine name points to, declared out of alphabetical order */
enum EngineFamily {
  generateContent: "generate_content",
  chatCompletions: "chat_completions",
  onnxRecognizer: "onnx_recognizer",
}

/** Input to which a family gives meaning */
enum FamilyInput {
  endpoint: "endpoint",
  maxOutputTokens: "maxOutputTokens",
  maxConcurrency: "maxConcurrency",
  packageDirectory: "packageDirectory",
  cropMargin: "cropMargin",
}

/** Stage of a reading configuration */
enum StagePosition {
  full: "full",
  escalation: "escalation",
}

/** Declaration of one family */
model EngineFamilyDeclaration {
  /** Wire name of the family */
  family: EngineFamily;
  /** Profile kinds that the family accepts */
  profileKinds: ProfileKind[];
  /** Inputs to which the family gives meaning */
  inputs: FamilyInput[];
  /** Inputs that every registration of the family carries */
  @maxItems(3)
  requiredInputs: FamilyInput[];
  /** Stages that can hold a reader of the family */
  stages: StagePosition[];
  /** Calls per batch */
  @minValue(1)
  batch: int32;
  /** Free remark */
  remark?: string;
}

/** Generation API family */
@constant
model GenerateContentEngineFamily extends EngineFamilyDeclaration {
  family: EngineFamily.generateContent;
  profileKinds: [ProfileKind.localLlm, ProfileKind.cloudLlm];
  inputs: [
    FamilyInput.endpoint,
    FamilyInput.maxOutputTokens,
    FamilyInput.maxConcurrency,
    FamilyInput.cropMargin,
  ];
  requiredInputs: [FamilyInput.maxOutputTokens, FamilyInput.maxConcurrency];
  stages: [StagePosition.escalation];
  batch: 4;
  remark: "only the escalation stage";
}

/** Chat completion family */
@constant
model ChatCompletionsEngineFamily extends EngineFamilyDeclaration {
  family: EngineFamily.chatCompletions;
  profileKinds: [ProfileKind.cloudLlm, ProfileKind.localLlm];
  inputs: [FamilyInput.endpoint, FamilyInput.maxConcurrency];
  requiredInputs: [];
  stages: [StagePosition.escalation, StagePosition.full];
  batch: 1;
}

/** In-process recognizer family */
@constant
model OnnxRecognizerEngineFamily extends EngineFamilyDeclaration {
  family: EngineFamily.onnxRecognizer;
  profileKinds: [ProfileKind.localLlm];
  inputs: [FamilyInput.packageDirectory, FamilyInput.cropMargin];
  requiredInputs: [FamilyInput.maxConcurrency, FamilyInput.cropMargin];
  stages: [StagePosition.full];
  batch: 16;
}
