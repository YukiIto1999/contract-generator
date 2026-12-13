import {
  ChatCompletionsEngineFamily,
  EngineFamily,
  EngineFamilyDeclaration,
  FamilyInput,
  GenerateContentEngineFamily,
  OnnxRecognizerEngineFamily,
  ProfileKind,
  StagePosition,
} from "./contract.js";

/**
 * Exact wire JSON of a value through its generated codec
 * @typeParam T - Generated declaration
 * @param codec - Generated codec of the declaration
 * @param codec.encode - Exact JSON encoding
 * @param value - Value to encode
 * @returns Parsed JSON document
 */
function wire<T>(
  codec: { encode(value: T): { unwrap(): string } },
  value: T,
): unknown {
  return JSON.parse(codec.encode(value).unwrap());
}

/** Each constant as a value of the model it extends */
const families: readonly EngineFamilyDeclaration[] = [
  GenerateContentEngineFamily,
  ChatCompletionsEngineFamily,
  OnnxRecognizerEngineFamily,
];
void families;

process.stdout.write(
  JSON.stringify({
    constants: {
      GenerateContentEngineFamily: wire(EngineFamilyDeclaration, GenerateContentEngineFamily),
      ChatCompletionsEngineFamily: wire(EngineFamilyDeclaration, ChatCompletionsEngineFamily),
      OnnxRecognizerEngineFamily: wire(EngineFamilyDeclaration, OnnxRecognizerEngineFamily),
    },
    members: {
      ProfileKind: ProfileKind.members.map((member) => wire(ProfileKind, member)),
      EngineFamily: EngineFamily.members.map((member) => wire(EngineFamily, member)),
      FamilyInput: FamilyInput.members.map((member) => wire(FamilyInput, member)),
      StagePosition: StagePosition.members.map((member) => wire(StagePosition, member)),
    },
  }) + "\n",
);
