import "../dist/index.js";

using TypeSpec.Reflection;

namespace ContractGenerator;

/**
 * Nominal scalar role independent of wire representation
 * @param target Scalar owning a separate nominal role
 */
extern dec distinct(target: Scalar);

/**
 * Model template additionally published as one generic type in targets with structural generics (TypeScript), while every instance stays its own named declaration
 * @param target Model template whose fields are template parameters, named declarations, arrays of them or unions of one with null
 */
extern dec generic(target: Model);

/**
 * Model published as one named value of the model it extends rather than as a type, in every target
 * @param target Model extending its value's type whose properties are literals, enum members or tuples of them
 */
extern dec constant(target: Model);

/**
 * Named operation result paths rather than a payload union
 * @param target Named exhaustive operation result union
 */
extern dec outcomes(target: Union);

/**
 * Scalar source spelling retention independent of nominal role
 * @param target Scalar requiring source spelling in addition to its value
 */
extern dec preserveLexical(target: Scalar);

/**
 * Request rebuilt from results of the named read operations and written back, so a client that received members unknown to it from any of them refuses to send it rather than drop those members
 * @param target Operation whose input is built from results of the sources
 * @param sources Public read operations whose results the input is rebuilt from
 */
extern dec writeBack(target: Operation, ...sources: Operation[]);

/**
 * Mandatory transport interpretations
 * @param target Operation requiring every listed binding
 * @param bindings Required transports
 */
extern dec publish(target: Operation, bindings: valueof ("http" | "ipc")[]);

/**
 * HTTP route and request body ownership
 * @param target Operation receiving the HTTP route
 * @param method HTTP request method
 * @param path Absolute route template of nonempty segments without dot segments, where each placeholder fills a whole segment
 * @param body Parameter name or * for remaining parameters or - for no body
 */
extern dec httpBinding(target: Operation, method: valueof string, path: valueof string, body?: valueof string);

/**
 * multipart/form-data request body of the remaining parameters, one part per parameter named by its wire name: a @filePart model is a file part and an array of them is one file part per element, a primitive value is a text/plain part spelled like a nonbody parameter, and any other value is an application/json part
 * @param target Operation whose @httpBinding body selector is *
 * @param limits Part wire name mapped to the largest accepted part body in bytes, checked per element of a repeated file part; the provider rejects a larger part at its position with the maxBytes rule
 */
extern dec httpMultipart(target: Operation, limits?: valueof Record<int32>);
/**
 * Largest accepted HTTP request body in bytes. On an operation it bounds that operation's request; on a namespace it bounds every operation of the namespace and its nested namespaces that has no nearer declaration. The provider stops reading a longer body and rejects it at the root with the maxBytes rule
 * @param target Operation or namespace whose requests are bounded
 * @param maxBytes Positive number of bytes
 */
extern dec httpBodyLimit(target: Operation | Namespace, maxBytes: valueof int32);
/**
 * Deepest accepted nesting of JSON arrays and objects, the outermost one counting as 1, in every document the contract decodes, including unknown members. On the selected namespace or its nearest declaring ancestor it bounds the whole contract; decoding a deeper document stops and rejects it at the root with the maxDepth rule
 * @param target Namespace whose contract is bounded
 * @param maxDepth Positive nesting depth
 */
extern dec jsonDepthLimit(target: Namespace, maxDepth: valueof int32);
/**
 * File part of a multipart/form-data request body: the part Content-Type is contentType, its Content-Disposition filename is filename and its body is contents
 * @param target Model with exactly a required string contentType, an optional or required string filename and a required base64-encoded bytes contents
 */
extern dec filePart(target: Model);

/**
 * Binary file result of an HTTP outcome whose body is streamed rather than held in memory: the response Content-Type is contentType, which lies in the media range of the result, its Content-Disposition is attachment with filename when present, and its body is contents. Only the whole payload of an outcome of an operation without an IPC binding may be a StreamedFile, and each target gives contents its own stream type
 */
model StreamedFile {}
/**
 * Nonbody scalar parameter placement
 * @param target Operation owning the input parameter
 * @param parameter Canonical operation parameter name
 * @param location HTTP parameter location
 * @param wireName Name on the wire
 */
extern dec httpParameter(target: Operation, parameter: valueof string, location: valueof ("path" | "query" | "header"), wireName: valueof string);

/**
 * Exact result identification before body decoding
 * @param target Operation owning the named outcome
 * @param outcomeName Canonical named result
 * @param status Exact HTTP response status
 * @param mediaType Body media type absent for a void result
 * @param headers Exact header selectors
 */
extern dec httpResult(target: Operation, outcomeName: valueof string, status: valueof int32, mediaType?: valueof string, headers?: valueof Record<string>);

/**
 * API key credential scheme named after the model in HTTP security requirements, whose doc comment describes it
 * @param target Model without properties naming the scheme with letters, digits, dot, hyphen or underscore
 * @param location Where the client presents the key
 * @param name Header, query parameter or cookie name: an HTTP token for a header or cookie, and text without whitespace or control characters for a query parameter
 */
extern dec httpApiKeyAuth(target: Model, location: valueof ("header" | "query" | "cookie"), name: valueof string);

/**
 * Bearer token credential scheme of the Authorization header named after the model in HTTP security requirements, whose doc comment describes it
 * @param target Model without properties naming the scheme with letters, digits, dot, hyphen or underscore
 */
extern dec httpBearerAuth(target: Model);

/**
 * One alternative set of credentials the HTTP route requires: a request satisfies the alternative by presenting every listed scheme, each declaration adds another alternative, and an alternative without schemes admits a request without credentials. Generated clients and providers neither present nor verify credentials; the host transport and authentication own them
 * @param target Operation with an HTTP publication
 * @param schemes Models marked @httpApiKeyAuth or @httpBearerAuth
 */
extern dec httpSecurity(target: Operation, ...schemes: Model[]);

/**
 * Host supplied IPC command
 * @param target Operation exposed through the host transport
 * @param command Transport command name
 */
extern dec ipcBinding(target: Operation, command: valueof string);

/**
 * Exact IPC envelope result identification
 * @param target Operation owning the named outcome
 * @param outcomeName Canonical named result
 * @param tag Unique response tag
 */
extern dec ipcResult(target: Operation, outcomeName: valueof string, tag: valueof string);

/**
 * Binding-local wire representation
 * @param target Scalar or scalar-valued property receiving the override
 * @param binding Transport whose encoding is overridden
 * @param encoding Representation for this binding
 */
extern dec bindingEncoding(target: Scalar | ModelProperty, binding: valueof ("http" | "ipc"), encoding: valueof ("json" | "string" | "base64" | "base64url" | "rfc3339" | "unixTimestamp"));

/**
 * Provider acceptance default applied only to an omitted optional field
 * @param target Optional field receiving the provider-only default
 * @param value Exact logical constant validated against the normalized field contract for every binding: numbers and booleans are written as values even when a binding encodes them as text, bytes are an array of integers from 0 through 255, and date-times and durations use their fromISO constructor (a utcDateTime has a zero offset, a duration is the date-time form or a bare PnW week form)
 */
extern dec providerDefault(target: ModelProperty, value: valueof (numeric | unknown));
