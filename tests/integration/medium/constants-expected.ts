/** Checkout-relative source of the catalog contract that every target publishes as constants */
export const constantsSource = "tests/fixtures/contracts/constants.tsp";

/** Namespace of the catalog contract */
export const constantsNamespace = "Catalog";

/** Wire JSON of each `@constant` model of the catalog contract, as its source declares the value */
export const expectedConstants = {
  GenerateContentEngineFamily: {
    family: "generate_content",
    profileKinds: ["local_llm", "cloud_llm"],
    inputs: ["endpoint", "maxOutputTokens", "maxConcurrency", "cropMargin"],
    requiredInputs: ["maxOutputTokens", "maxConcurrency"],
    stages: ["escalation"],
    batch: 4,
    remark: "only the escalation stage",
  },
  ChatCompletionsEngineFamily: {
    family: "chat_completions",
    profileKinds: ["cloud_llm", "local_llm"],
    inputs: ["endpoint", "maxConcurrency"],
    requiredInputs: [],
    stages: ["escalation", "full"],
    batch: 1,
  },
  OnnxRecognizerEngineFamily: {
    family: "onnx_recognizer",
    profileKinds: ["local_llm"],
    inputs: ["packageDirectory", "cropMargin"],
    requiredInputs: ["maxConcurrency", "cropMargin"],
    stages: ["full"],
    batch: 16,
  },
} as const;

/** Wire JSON of every member of each enumeration of the catalog contract in declaration order */
export const expectedMembers = {
  ProfileKind: ["local_llm", "cloud_llm"],
  EngineFamily: ["generate_content", "chat_completions", "onnx_recognizer"],
  FamilyInput: ["endpoint", "maxOutputTokens", "maxConcurrency", "packageDirectory", "cropMargin"],
  StagePosition: ["full", "escalation"],
} as const;

/** Observation that each target's consumer prints: encoded constants and encoded member lists */
export const expectedObservation = { constants: expectedConstants, members: expectedMembers };
