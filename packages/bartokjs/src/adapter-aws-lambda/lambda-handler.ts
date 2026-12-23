import { Buffer, isUtf8 } from "node:buffer";
import { createReadStream } from "node:fs";
import { printError, type Handler } from "../composer.ts";
import {
	behindProxy,
	createForwarding,
	type ForwardingOptions,
} from "../forwarding.ts";
import { parseRequestTarget } from "../request-target.ts";
import type { BaseContext } from "../request.ts";
import {
	BartokResponse,
	FILE,
	type FileBody,
	type SerializedResponse,
} from "../response.ts";
import type {
	AwsLambdaGlobal,
	LambdaContext,
	LambdaEvent,
	LambdaResponseStream,
	LambdaResult,
} from "./lambda-event.ts";
import { LambdaRequest, settled, type LambdaOwner } from "./lambda-request.ts";

/**
 * Options of {@link createLambdaHandler} and
 * {@link createStreamingLambdaHandler}. `origin` and `proxy` configure a
 * function that clients reach through a proxy, such as CloudFront in front
 * of a function URL.
 */
export interface LambdaHandlerOptions extends ForwardingOptions {
	/**
	 * Whether an event's path is as the client sent it, with its
	 * percent-encoding (`true`), or decoded (`false`). Function URLs send
	 * encoded paths, and HTTP APIs of API Gateway send decoded paths, in
	 * events of the same shape.
	 *
	 * By default, an event with a function URL's domain name
	 * (`….lambda-url.….on.aws`) is treated as encoded, and every other event
	 * as decoded. Set this option for other sources of events of this shape,
	 * which the adapter cannot recognize.
	 *
	 * The adapter encodes a decoded path again, so that nothing in it is
	 * decoded twice. Decoding cannot be undone: a `%2F` that an HTTP API
	 * decoded stays a slash.
	 */
	encodedPath?: boolean;
	/**
	 * Receives the errors that happen while a response is being sent, such
	 * as a header that cannot be sent or a body that fails, and the errors
	 * that a request reports, with the request context.
	 *
	 * Without this option, those errors go to the handler's
	 * `onUnhandledError`, and are printed with `console.error` if the handler
	 * has none. If the handler has no `onUnhandledError`, this function also
	 * receives the errors that happen while the handler runs. Setting one of
	 * the two is enough to receive every error.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
}

/**
 * Creates the handler of an AWS Lambda function that is invoked by a
 * function URL or by an HTTP API of API Gateway (payload format 2.0), and
 * that returns a complete response:
 *
 * ```ts
 * export const handler = createLambdaHandler(app.createHandler());
 * ```
 *
 * - The request is created from the event, which is in memory. The whole
 *   body is in the event, and the body limit applies to what the app
 *   receives of it.
 * - A streamed response body is read to its end before anything is sent.
 *   Lambda accepts up to 6 MB. To send a stream to the client as it is
 *   produced, use {@link createStreamingLambdaHandler}.
 * - **`waitUntil()` delays the response**: Lambda suspends a function when
 *   it returns, so the function does not return until that work is done.
 *   The streaming handler sends the response first.
 * - The client's address comes from the event, and the scheme is `https`.
 * - A request has no `abortSignal`, and its `aborted` stays `false`.
 *   Lambda does not notify a function when the client disconnects. There is
 *   no `closingSignal`.
 * - The request's `adapter` has the event as `event`, and the context
 *   object that came with it as `context`.
 *
 * The function fails for an event of another shape, with an error that
 * names the events that the adapter supports.
 */
export function createLambdaHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: LambdaHandlerOptions = {},
): (event: LambdaEvent, context: LambdaContext) => Promise<LambdaResult> {
	const { own, report, begin } = setUp(handler, options);

	// Always a promise: the runtimes before Node.js 24 take what a function
	// returns only when it is one.
	return async (event, context) => {
		const ctx = begin(event, context, undefined);
		if (!ctx) return bare(400);

		const request = ctx.request as LambdaRequest;
		const tell = (error: unknown): void => safely(report, error, ctx);

		// The composer turns every error into a response. What can still
		// throw is making a result of one: a status or a header that cannot
		// be sent, and a body that fails while it is read.
		let result: LambdaResult;
		try {
			result = await toResult(
				await handler.run(ctx, own),
				request.method,
				tell,
			);
		} catch (error) {
			tell(error);
			result = bare(500);
		}

		await settled(request);

		return result;
	};
}

/**
 * Creates the handler of an AWS Lambda function that streams its response,
 * behind a function URL with the invoke mode `RESPONSE_STREAM`.
 *
 * ```ts
 * export const handler = createStreamingLambdaHandler(app.createHandler());
 * ```
 *
 * Works as {@link createLambdaHandler}, except for the response:
 *
 * - A streamed body is sent as it is produced, and waits when the client
 *   reads more slowly.
 * - **`waitUntil()` does not delay the response**: the response ends
 *   first, and the function returns when that work is done.
 * - A body that fails after its first chunk makes the function fail, after
 *   the `waitUntil()` work is done. A failed invocation is the only way for
 *   a function to report an incomplete response. A function URL still ends
 *   the response for the client as it ends a complete one. The error is
 *   reported before that.
 * - The request's `adapter` has the response stream as `responseStream`.
 *
 * Requires the global `awslambda` of Lambda's runtime for Node.js, and
 * throws without it. A function that it creates does not return a usable
 * response to an invocation that is not a streaming one, such as an HTTP
 * API's. Use {@link createLambdaHandler} there.
 *
 * @throws {TypeError} outside of Lambda's runtime for Node.js.
 */
export function createStreamingLambdaHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: LambdaHandlerOptions = {},
): (
	event: LambdaEvent,
	responseStream: LambdaResponseStream,
	context: LambdaContext,
) => Promise<void> {
	const lambda = (globalThis as { awslambda?: AwsLambdaGlobal }).awslambda;
	if (
		typeof lambda?.streamifyResponse !== "function" ||
		typeof lambda.HttpResponseStream?.from !== "function"
	) {
		throw new TypeError(
			"Response streaming requires the Node.js runtime of AWS Lambda: the global `awslambda` is not defined here",
		);
	}

	const { own, report, begin } = setUp(handler, options);
	const from = (
		stream: LambdaResponseStream,
		head: Head,
	): LambdaResponseStream =>
		lambda.HttpResponseStream.from(stream, {
			statusCode: head.statusCode,
			headers: head.headers,
			cookies: head.cookies,
		});

	return lambda.streamifyResponse(
		async (
			event: LambdaEvent,
			responseStream: LambdaResponseStream,
			context: LambdaContext,
		): Promise<void> => {
			const ctx = begin(event, context, responseStream);
			if (!ctx) {
				await empty(from(responseStream, bareHead(400)));
				return;
			}

			const request = ctx.request as LambdaRequest;
			const tell = (error: unknown): void => safely(report, error, ctx);

			// Whether anything of the response was written: until then a
			// bare 500 can still be sent in its place.
			const state = { started: false };
			let failed = false;
			let failure: unknown;
			try {
				await send(
					from,
					responseStream,
					await handler.run(ctx, own),
					request.method,
					tell,
					state,
				);
			} catch (error) {
				tell(error);
				if (state.started) {
					failed = true;
					failure = error;
				} else {
					await empty(from(responseStream, bareHead(500)));
				}
			}

			await settled(request);

			// The status is sent: all that is left is a response that is
			// broken off, so that the client does not take what it has for
			// the whole. The runtime does that for a function that fails.
			if (failed) throw failure;
		},
	);
}

// What the two handlers have in common: where errors go, and how a context
// is made of an event.
function setUp(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: LambdaHandlerOptions,
): {
	own: ((error: unknown, ctx: BaseContext) => void) | undefined;
	report: (error: unknown, ctx: BaseContext) => void;
	begin: (
		event: LambdaEvent,
		context: LambdaContext,
		responseStream: LambdaResponseStream | undefined,
	) => BaseContext | undefined;
} {
	// An error goes to one place. What goes wrong in a run: to the handler's
	// own `onUnhandledError`, and to the one here when the handler has
	// none. What goes wrong here, while a response is made and sent, and
	// what a request reports: the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;
	const owner: LambdaOwner = {
		reportError: (error, request) => report(error, { request }),
		handler,
	};

	// Behind a proxy the requests are of a class that says what the proxy
	// says. Which it is is settled here, once.
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(LambdaRequest, forwarding)
		: LambdaRequest;

	const encodedPath = options.encodedPath;

	// Filling a prepared context is the fastest way in. This is done while
	// the function is started, which every environment pays once.
	handler.prepare(["request"]);

	return {
		own,
		report,
		// The context of a request, or `undefined` for a path that must be
		// answered with a 400.
		begin(event, context, responseStream) {
			if (event.version !== "2.0") {
				throw new TypeError(
					"The handler only supports events in payload format 2.0, which Lambda function URLs and API Gateway HTTP APIs send. It was invoked with " +
						(typeof event.version === "string"
							? `an event of version ${event.version}`
							: "an event without a version"),
				);
			}

			let path = event.rawPath;
			if (
				!(
					encodedPath ??
					event.requestContext.domainName?.includes(".lambda-url.")
				) &&
				DECODED.test(path)
			) {
				// What is a character of the path here, and would be read as
				// something else: the start of an escape, of the query, of a
				// fragment. The parser below encodes the rest.
				path = path.replace(DECODED_EACH, escape);
			}

			const query = event.rawQueryString;
			const target = parseRequestTarget(query ? path + "?" + query : path);
			if (!target) return undefined;

			const ctx = handler.createContext();
			ctx.request = new RequestClass(
				event,
				context,
				responseStream,
				owner,
				target.path,
				target.queryString,
			);

			return ctx;
		},
	};
}

// eslint-disable-next-line no-control-regex
const DECODED = /[\x00-\x20%?#\\\x7f]/;
// eslint-disable-next-line no-control-regex
const DECODED_EACH = /[\x00-\x20%?#\\\x7f]/g;

const escape = (char: string): string =>
	"%" + char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");

// The status, the headers and the cookies of a response, as both kinds of
// answer have them.
interface Head {
	statusCode: number;
	headers: Record<string, string>;
	cookies?: string[];
}

// The same for a stream, which is told that nothing comes.
function bareHead(statusCode: number): Head {
	return { statusCode, headers: { "content-length": "0" } };
}

function bare(statusCode: number): LambdaResult {
	return { statusCode, headers: {}, body: "", isBase64Encoded: false };
}

// The head of a response, and the length that the response says it has,
// or -1. All of it is looked at before anything is sent: an error that is
// thrown here leaves a response that a bare 500 can still be sent for.
//
// The length is not among the headers: who sends the response writes one,
// by what the body is.
function headOf(
	response: SerializedResponse,
	own: boolean,
): { head: Head; length: number } {
	const statusCode = response.status;
	if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) {
		throw new RangeError(
			`Invalid status code ${statusCode}: AWS Lambda requires a whole number from 100 to 599`,
		);
	}

	// Without a prototype: a header may have the name of what every object
	// has.
	const headers = Object.create(null) as Record<string, string>;
	const head: Head = { statusCode, headers };
	let length = -1;

	const put = (name: string, value: string): void => {
		switch (name) {
			case "content-length":
				length = lengthOf(value);
				return;
			// Headers of one connection, and a function has none: an HTTP API
			// sends them on as they are, and over HTTP/2 a client takes
			// `upgrade` for a protocol error.
			case "connection":
			case "keep-alive":
			case "proxy-connection":
			case "transfer-encoding":
			case "upgrade":
				return;
		}

		checkHeader(name, value);

		// Each cookie is an entry of its own, which is what the field is for.
		if (name === "set-cookie") {
			(head.cookies ??= []).push(value);
			return;
		}

		const before = headers[name];
		headers[name] = before === undefined ? value : before + ", " + value;
	};

	if (own) {
		const given = (response as BartokResponse).peekHeaders();
		if (given) {
			// Read the storage directly: no sorting and no iterator.
			const flat = given.flat;
			for (let i = 0; i < flat.length; i += 2) put(flat[i]!, flat[i + 1]!);
		} else {
			const type = (response as BartokResponse).contentType;
			if (type !== undefined) put("content-type", type);
		}
	} else {
		// Iteration gives each cookie by itself, under the same name.
		for (const [name, value] of response.headers) {
			put(name.toLowerCase(), value);
		}
	}

	return { head, length };
}

// What HTTP lets a header's name and value be, which is what Node holds a
// response to. What is sent here is JSON, which takes anything: what the
// platform makes of a line break in a value is not for an app to find out.
const VALID_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const INVALID_VALUE = /[^\t\x20-\x7e\x80-\xff]/;

function checkHeader(name: string, value: string): void {
	if (!VALID_NAME.test(name)) {
		throw new TypeError(
			`Invalid character in a header name: ${JSON.stringify(name)}`,
		);
	}
	if (INVALID_VALUE.test(value)) {
		throw new TypeError(`Invalid character in the value of the header ${name}`);
	}
}

function lengthOf(value: string): number {
	const length = Number(value);
	if (!Number.isSafeInteger(length) || length < 0 || value.trim() === "") {
		throw new TypeError(
			`Invalid content-length header of a response: ${JSON.stringify(value)}`,
		);
	}
	return length;
}

function hasNoBody(status: number): boolean {
	return status === 204 || status === 205 || status === 304 || status < 200;
}

type Streamed = Exclude<SerializedResponse["body"], null | string | Uint8Array>;

function isStreamed(body: SerializedResponse["body"]): body is Streamed {
	return (
		body !== null && typeof body !== "string" && !(body instanceof Uint8Array)
	);
}

function claim(response: SerializedResponse): boolean {
	const own = response instanceof BartokResponse;
	if (own) {
		if (response.used) {
			throw new TypeError(
				"The response was already sent. A response can only be sent once: create a new one for each request.",
			);
		}
		response.used = true;
	}

	return own;
}

// The head of a response that is sent without its body: to a HEAD, and
// with a status that has none. A HEAD is told the length that a GET would
// get, where the response says it or its body is there to be measured, and
// so is a 304, which may say that of what it stands for.
function withoutBody(
	head: Head,
	length: number,
	response: SerializedResponse,
	method: string,
	tell: (error: unknown) => void,
): Head {
	const body = response.body;
	const status = head.statusCode;

	if (isStreamed(body)) {
		discard(body, tell);
	} else if (length < 0 && !hasNoBody(status)) {
		length =
			body === null
				? 0
				: typeof body === "string"
					? Buffer.byteLength(body)
					: body.byteLength;
	}

	if (length >= 0 && (status === 304 || (method === "HEAD" && status >= 200))) {
		head.headers["content-length"] = String(length);
	}

	return head;
}

// A response as the result of a function: its body whole, as a text where
// it is one, and in base64 otherwise.
async function toResult(
	response: SerializedResponse,
	method: string,
	tell: (error: unknown) => void,
): Promise<LambdaResult> {
	const own = claim(response);
	const { head, length } = headOf(response, own);
	const body = response.body;

	if (method === "HEAD" || hasNoBody(head.statusCode)) {
		return result(withoutBody(head, length, response, method, tell), "", false);
	}

	if (body === null) return result(head, "", false);
	if (typeof body === "string") return result(head, body, false);

	let bytes: Buffer;
	if (body instanceof Uint8Array) {
		bytes = Buffer.isBuffer(body)
			? body
			: Buffer.from(body.buffer, body.byteOffset, body.byteLength);
	} else {
		bytes = await collect(body);

		// What the response said of its length holds for what is sent.
		if (length >= 0) {
			if (bytes.byteLength < length) {
				throw endedEarly(bytes.byteLength, length);
			}
			bytes = bytes.subarray(0, length);
		}
	}

	// Bytes that are a text in UTF-8 go as that text, which is the same
	// bytes when the platform sends it, and a third less of what a function
	// may answer with than base64.
	return isUtf8(bytes)
		? result(head, bytes.toString("utf-8"), false)
		: result(head, bytes.toString("base64"), true);
}

function result(
	head: Head,
	body: string,
	isBase64Encoded: boolean,
): LambdaResult {
	return head.cookies
		? {
				statusCode: head.statusCode,
				headers: head.headers,
				cookies: head.cookies,
				body,
				isBase64Encoded,
			}
		: {
				statusCode: head.statusCode,
				headers: head.headers,
				body,
				isBase64Encoded,
			};
}

const endedEarly = (sent: number, total: number): Error =>
	new Error(
		`The response body ended after ${sent} bytes, and its content-length is ${total}`,
	);

// What is read of a body that comes over time, and how many bytes come
// when the body itself knows. A file is read by a stream of the file system
// itself, and no more of it than the response says, also when it has grown.
function sourceOf(body: Streamed): {
	source: AsyncIterable<Uint8Array>;
	length: number;
} {
	const file = (body as Partial<FileBody>)[FILE];
	return file
		? {
				source: createReadStream(file.path, {
					start: file.start,
					end: file.end,
				}) as AsyncIterable<Uint8Array>,
				length: file.end - file.start + 1,
			}
		: { source: body, length: -1 };
}

async function collect(body: Streamed): Promise<Buffer> {
	const chunks: Uint8Array[] = [];
	let total = 0;
	for await (const chunk of sourceOf(body).source) {
		chunks.push(chunk);
		total += chunk.byteLength;
	}

	return Buffer.concat(chunks, total);
}

// Sends a response to the stream of a function. It returns when the stream
// has taken all of it.
//
// The runtime sends the status and the headers with the first write, and
// sends nothing of them without one: so a response without a body writes
// too, an empty string, and nothing is given to `end()`, which goes past
// that.
//
// A response says its length where that is known: of a body that is whole,
// of a file, and what the response itself says of one that comes over time.
async function send(
	from: (stream: LambdaResponseStream, head: Head) => LambdaResponseStream,
	stream: LambdaResponseStream,
	response: SerializedResponse,
	method: string,
	tell: (error: unknown) => void,
	state: { started: boolean },
): Promise<void> {
	const own = claim(response);
	const { head, length } = headOf(response, own);
	const body = response.body;

	if (method === "HEAD" || hasNoBody(head.statusCode)) {
		withoutBody(head, length, response, method, tell);
		state.started = true;
		await empty(from(stream, head));
		return;
	}

	if (!isStreamed(body)) {
		const size =
			body === null
				? 0
				: typeof body === "string"
					? Buffer.byteLength(body)
					: body.byteLength;
		head.headers["content-length"] = String(size);

		state.started = true;
		const out = from(stream, head);
		out.write(size === 0 ? "" : body!);
		await ended(out);
		return;
	}

	const { source, length: known } = sourceOf(body);
	const total = length >= 0 ? length : known;
	if (total >= 0) head.headers["content-length"] = String(total);

	// The body is asked for its first piece before anything is written, so
	// that one that fails at once can still be answered with a 500, and one
	// that ends with nothing where its response says a length.
	const iterator = source[Symbol.asyncIterator]();
	let next = await iterator.next();
	if (next.done && total > 0) throw endedEarly(0, total);

	state.started = true;
	const out = from(stream, head);
	let sent = 0;
	try {
		let ok = true;
		let first = true;
		for (;;) {
			let chunk = next.done ? undefined : next.value;
			// No more than the response said.
			if (chunk && total >= 0 && sent + chunk.byteLength > total) {
				chunk = chunk.subarray(0, total - sent);
			}

			if (chunk && chunk.byteLength > 0) {
				sent += chunk.byteLength;
				ok = out.write(chunk);
			} else if (first) {
				out.write("");
			}
			first = false;

			if (next.done || sent === total) break;

			// The stream has more than it could send: the body waits.
			if (!ok) await drained(out);

			next = await iterator.next();
		}

		if (total >= 0 && sent < total) throw endedEarly(sent, total);
	} catch (error) {
		// For when it was the stream that failed: the body is told that
		// nobody reads on. One that failed itself has nothing left to hear.
		void Promise.resolve()
			.then(() => iterator.return?.())
			.catch(() => {});
		throw error;
	}

	// All of the bytes that the response said are sent. A body that has
	// more is told that nobody reads on.
	if (!next.done) {
		void Promise.resolve()
			.then(() => iterator.return?.())
			.catch(() => {});
	}

	await ended(out);
}

// Ends a response that has no body.
function empty(out: LambdaResponseStream): Promise<void> {
	out.write("");
	return ended(out);
}

function ended(out: LambdaResponseStream): Promise<void> {
	const taken = until(out, "finish");
	out.end();
	return taken;
}

function drained(out: LambdaResponseStream): Promise<void> {
	return until(out, "drain");
}

// Waits for an event of the stream. A stream that fails, or that is closed
// before the event has come, fails this: nothing would wake it otherwise,
// and the function would wait until it is stopped.
function until(out: LambdaResponseStream, event: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const done = (): void => {
			out.removeListener(event, onEvent);
			out.removeListener("error", onError);
			out.removeListener("close", onClose);
		};
		const onEvent = (): void => {
			done();
			resolve();
		};
		const onError = (error: unknown): void => {
			done();
			reject(error instanceof Error ? error : new Error(String(error)));
		};
		const onClose = (): void => {
			done();
			reject(
				new Error(
					"The response stream was closed before the response was sent",
				),
			);
		};
		out.once(event, onEvent);
		out.once("error", onError);
		out.once("close", onClose);
	});
}

// Lets the source of a body know that nobody is going to read it. What it
// throws at that is reported.
function discard(body: Streamed, tell: (error: unknown) => void): void {
	let told: Promise<unknown> | undefined;
	if (body instanceof ReadableStream) {
		told = body.cancel();
	} else if (
		typeof (body as { destroy?: unknown }).destroy === "function" &&
		typeof (body as { pipe?: unknown }).pipe === "function"
	) {
		// A stream of Node.
		(body as unknown as { destroy(): void }).destroy();
	} else {
		// A generator that has not started is finished by this without
		// running any of its code. An iterable that is no iterator has not
		// begun anything: a file is one, and is not opened.
		const iterator = body as Partial<AsyncIterator<Uint8Array>>;
		if (typeof iterator.return === "function") {
			told = Promise.resolve(iterator.return());
		}
	}

	told?.catch(tell);
}

function safely<Ctx>(
	report: (error: unknown, ctx: Ctx) => void,
	error: unknown,
	ctx: Ctx,
): void {
	try {
		report(error, ctx);
	} catch {
		// Nothing sensible is left to do with an error from the reporter.
	}
}
