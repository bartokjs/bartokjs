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
 * The options of {@link createLambdaHandler} and of
 * {@link createStreamingLambdaHandler}. `origin` and `proxy` are for a
 * function with something in front of it that the public comes by, such as
 * CloudFront in front of a function URL.
 */
export interface LambdaHandlerOptions extends ForwardingOptions {
	/**
	 * Whether the path of an event is as the client sent it, with its
	 * percent-encoding (`true`), or decoded (`false`). A function URL gives
	 * the first and an HTTP API of API Gateway the second, in events of one
	 * shape.
	 *
	 * Without it, an event whose domain name is that of a function URL
	 * (`….lambda-url.….on.aws`) is taken for the first, and every other for
	 * the second. Say it for what the adapter cannot know: something else
	 * that makes events of this shape.
	 *
	 * A path that came decoded is encoded again, so that nothing in it is
	 * decoded twice. What decoding lost stays lost: a `%2F` that an HTTP
	 * API made a slash of is a slash.
	 */
	encodedPath?: boolean;
	/**
	 * Receives an error that left no response to send, such as a header that
	 * cannot be sent or a body that failed, and the errors that are reported
	 * for a request, with the context of the request.
	 *
	 * Without it they go to the `onUnhandledError` that the handler was made
	 * with, and are printed with `console.error` when it has none. And when
	 * the handler has none, this one is given what goes wrong in a run as
	 * well: so one of the two is enough to hear of everything.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
}

/**
 * Turns a handler into the handler of a function on AWS Lambda that is
 * invoked by a function URL or by an HTTP API of API Gateway (payload
 * format 2.0), and answers with a response that is whole:
 *
 * ```ts
 * export const handler = createLambdaHandler(app.createHandler());
 * ```
 *
 * - The request is made of the event, which is in memory: its body is
 *   there whole, and a limit is held for what an app is given of it.
 * - A body of a response that comes over time is read to its end before
 *   anything is sent. Lambda takes 6 MB; a stream that is to reach the
 *   client as it is made needs {@link createStreamingLambdaHandler}.
 * - **What a request is given with `waitUntil()` holds the response back**:
 *   a function is stopped when it returns, so it does not return before
 *   that work is done. The streaming handler sends the response first.
 * - The address of the client is the one that the event says, and the
 *   scheme is `https`.
 * - A request has no `abortSignal`, and its `aborted` stays `false`:
 *   nothing tells a function of a client that goes away. There is no
 *   `closingSignal`.
 * - The event and what the function was given beside it are on the
 *   request's `adapter`, as `event` and `context`.
 *
 * An event of another shape is not answered: the function fails, with an
 * error that says what the adapter is for.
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
 * Turns a handler into the handler of a function on AWS Lambda whose
 * response is streamed: one behind a function URL with the invoke mode
 * `RESPONSE_STREAM`.
 *
 * ```ts
 * export const handler = createStreamingLambdaHandler(app.createHandler());
 * ```
 *
 * It is as {@link createLambdaHandler}, but for the response:
 *
 * - A body that comes over time is sent as it comes, and waits when the
 *   client is slower.
 * - **What a request is given with `waitUntil()` does not hold the
 *   response back**: the response is ended first, and the function
 *   returns when that work is done.
 * - A body that fails after its first chunk fails the function, once the
 *   work above is done, which is all that a function can do to say that
 *   what was sent is not the whole. A function URL ends the response for
 *   the client as it ends a whole one all the same. The error is reported
 *   before.
 * - The stream of the response is on the request's `adapter`, as
 *   `responseStream`.
 *
 * It needs the global `awslambda` of Lambda's runtime for Node.js, and
 * throws where there is none. A function that is made with it answers
 * nothing useful to an invocation that is not streamed, as that of an HTTP
 * API is: use {@link createLambdaHandler} there.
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
			"A response is streamed inside the Node.js runtime of AWS Lambda, which has the global `awslambda`, and there is none here",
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
					"This function takes events of payload format 2.0, which a function URL and an HTTP API of API Gateway send, and was invoked with " +
						(typeof event.version === "string"
							? `one of version ${event.version}`
							: "something else"),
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
			`The status of a response on AWS Lambda is a whole number from 100 to 599, and this is ${statusCode}`,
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
			`The name of a header has a character that cannot be sent: ${JSON.stringify(name)}`,
		);
	}
	if (INVALID_VALUE.test(value)) {
		throw new TypeError(
			`The header ${name} has a character in its value that cannot be sent`,
		);
	}
}

function lengthOf(value: string): number {
	const length = Number(value);
	if (!Number.isSafeInteger(length) || length < 0 || value.trim() === "") {
		throw new TypeError(
			`The content-length of a response is no length: ${JSON.stringify(value)}`,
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
				"The response was sent before. A response is for one request: make one each time.",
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
		`The body ended after ${sent} of the ${total} bytes that its response says`,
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
				new Error("The stream of the response was closed before it was sent"),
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
