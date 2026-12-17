import type { ContractModel, ContractType } from "../model/contract-model.js";
import { compareText } from "../model/ordering.js";
import {
  bytesId,
  field,
  nameOf,
  objectNode,
  operation,
  origin,
  outcome,
  projectionSample,
  result,
  stringId,
  use,
} from "./projection-sample.fixture.js";

/** Identity of a file part whose contentType is a closed enum */
const documentId = "Sample.Document";
/** Identity of the closed media type domain of the document file part */
const documentMediaId = "Sample.DocumentMedia";
/** Identity of a file part whose contentType is an open string */
const noteId = "Sample.Note";
/** Identity of the repeated document file part */
const documentsId = "Sample.Documents";

/** @filePart object node of contentType and contents
 * @param id - Node identity and name
 * @param contentTypeId - Identity of the contentType value domain
 * @returns File part declaration
 */
function filePartNode(id: string, contentTypeId: string): ContractType {
  return {
    kind: "object",
    id,
    name: nameOf(id),
    description: "",
    origin,
    exported: true,
    fields: [field("contentType", contentTypeId), field("contents", bytesId)],
    filePart: true,
  };
}

/** Nodes of the multipart operation: a closed media type enum listed in an order other than its member names, file parts of a closed and an open contentType, and a repeated file part
 * @returns Declarations added to the sample contract
 */
function filePartNodes(): ContractType[] {
  return [
    {
      kind: "enum",
      id: documentMediaId,
      name: nameOf(documentMediaId),
      description: "",
      origin,
      exported: true,
      members: [
        { name: "pdf", value: { kind: "string", value: "application/pdf" } },
        { name: "png", value: { kind: "string", value: "image/png" } },
      ],
      listed: ["png", "pdf"],
    },
    filePartNode(documentId, documentMediaId),
    filePartNode(noteId, stringId),
    {
      kind: "array",
      id: documentsId,
      name: nameOf(documentsId),
      description: "",
      origin,
      exported: false,
      element: use(documentId),
      constraints: { minItems: 0, maxItems: 500 },
    },
    objectNode("Sample.attach.Input", [
      field("cover", documentId),
      field("note", noteId),
      {
        ...field("pages", documentsId),
        type: { ...use(documentsId), constraints: { minItems: 1, maxItems: 900 } },
      },
    ]),
  ];
}

/** Sample contract with one more operation whose multipart body has a single, an open and a repeated file part
 * @returns Complete contract model whose file part media types follow from its contentType domains
 */
export function filePartSample(): ContractModel {
  const sample = projectionSample();
  const attach = operation(
    "attach",
    "Sample.attach.Input",
    {
      method: "POST",
      path: "/attach",
      parameters: [],
      requestMediaType: "multipart/form-data",
      security: [],
      body: {
        kind: "multipart",
        parts: [
          { parameter: "cover", kind: "file", repeated: false },
          { parameter: "note", kind: "file", repeated: false },
          { parameter: "pages", kind: "file", repeated: true },
        ],
      },
      results: [result("Attached", 204, undefined)],
    },
    [outcome("Attached", undefined)],
  );
  return {
    ...sample,
    types: [...sample.types, ...filePartNodes()].sort((left, right) =>
      compareText(left.id, right.id),
    ),
    operations: [...sample.operations, attach].sort((left, right) =>
      compareText(left.id, right.id),
    ),
  };
}
