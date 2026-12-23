import { createReadStream } from "node:fs";
import { STATUS_CODES } from "node:http";
import { Readable } from "node:stream";
import {
	BartokResponse,
	FILE,
	UPGRADE,
	type BaseContext,
	type FileBody,
	type Handler,
	type SerializedResponse,
	type Upgrade,
	type UpgradeBody,
} from "bartokjs";
import {
	behindProxy,
	createForwarding,
	parseRequestTarget,
	printError,
	type ListenerForwardingOptions,
} from "bartokjs/adapter";
import type {
	HttpRequest,
	HttpResponse,
	WebSocket,
	WebSocketBehavior,
} from "uWebSockets.js";
import {
	finish,
	finishLast,
	isCounted,
	isOver,
	leave,
	settle,
	upgrades,
	UWebSocketsRequest,
	whenGone,
	type InFlight,
	type Owner,
} from "./uws-request.ts";

/**
 * Options of {@link createUWebSocketsHandler}. `origin` and `proxy`
 * configure a server behind a proxy, as in Bartok's own adapters.
 */
export interface UWebSocketsHandlerOptions extends ListenerForwardingOptions {
	/**
	 * Scheme of every request: `"https"` for an `SSLApp`. The library does
	 * not report which of the two an app is, so this option must set it. By
	 * default, the scheme is `"http"`.
	 */
	scheme?: "http" | "https";
	/**
	 * Receives the errors that leave no response to send, such as a header
	 * that cannot be sent or a body that fails while it is sent, and the
	 * errors that are reported for a request. Each error comes with the
	 * request context.
	 *
	 * Without this option, these errors go to the handler's own
	 * `onUnhandledError`, and are printed with `console.error` if the
	 * handler has none. If the handler has no `onUnhandledError`, this
	 * function also receives the errors during a run. Either of the two is
	 * enough to receive every error.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
	/**
	 * Receives the promises given to `request.waitUntil()`. They never
	 * reject. Without this option, nothing tracks them.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * The requests' `closingSignal`: a signal that is aborted when the
	 * server starts to close.
	 */
	closingSignal?: AbortSignal;
}

/**
 * Converts a handler into a uWebSockets.js route handler:
 *
 * ```ts
 * import { App } from "uWebSockets.js";
 *
 * App()
 * 	.any("/*", createUWebSocketsHandler(app.createHandler()))
 * 	.listen(3000, () => {});
 * ```
 *
 * The uWebSockets.js app belongs to the program. The program manages the
 * app's other routes, its WebSockets, and how it listens.
 */
export function createUWebSocketsHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: UWebSocketsHandlerOptions = {},
): (res: HttpResponse, req: HttpRequest) => void {
	return createCountingHandler(handler, options, undefined);
}

/**
 * Creates the handler of `createUWebSocketsHandler()` for `serve()`, with
 * a count of the requests in flight, which a closing server waits for.
 *
 * @internal
 */
export function createCountingHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: UWebSocketsHandlerOptions,
	inFlight: InFlight | undefined,
): (res: HttpResponse, req: HttpRequest) => void {
	// An error goes to one place. What goes wrong in a run: to the handler's
	// own `onUnhandledError`, and to the one here when the handler has
	// none. What goes wrong here, while a response is written, and what a
	// request reports: the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const owner: Owner = {
		waitUntil: options.waitUntil ?? (() => {}),
		reportError: (error, request) => report(error, { request }),
		handler,
		closingSignal: options.closingSignal,
		inFlight,
	};

	const scheme = options.scheme ?? "http";

	// Behind a proxy the requests are of a class that says what the proxy
	// says. Which it is is settled here, once.
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(UWebSocketsRequest, forwarding)
		: UWebSocketsRequest;

	// Filling a prepared context is the fastest way in.
	handler.prepare(["request"]);

	return (res, req) => {
		// The library has taken the query off already. A target that is no
		// path does not get this far: it answers that with a 400 of its own.
		const target = parseRequestTarget(req.getUrl());
		if (!target) {
			res.writeStatus(BAD_REQUEST).end();
			return;
		}

		const query = req.getQuery();
		const request = new RequestClass(
			res,
			req,
			owner,
			scheme,
			target.path,
			// Without a `?` the library gives nothing, and after a `?` with
			// nothing behind it, the empty string.
			(query as string | undefined) === undefined ? "" : "?" + query,
		);

		const ctx = handler.createContext();
		ctx.request = request;

		// The composer turns every error into a response. What can still
		// throw is writing one: a status or a header that cannot be sent.
		try {
			const result = handler.run(ctx, own);

			if (result instanceof Promise) {
				leave(request);
				result.then(
					(response) => {
						if (isOver(request)) {
							discard(response.body, (error) => report(error, ctx));
							return;
						}

						// Outside of the library's own call, what is written
						// goes out together only when it is written in here.
						res.cork(() => {
							try {
								write(res, request, response, report, ctx);
							} catch (error) {
								fail(res, request, error, (e) => report(e, ctx));
							}
						});
					},
					(error: unknown) => {
						failLater(res, request, error, (e) => report(e, ctx));
					},
				);
			} else {
				write(res, request, result, report, ctx);
			}
		} catch (error) {
			fail(res, request, error, (e) => report(e, ctx));
		}
	};
}

/**
 * User data of a connection that the behavior of
 * {@link createUWebSocketsBehavior} upgraded: the functions for the
 * connection's events. Each function receives the library's WebSocket and
 * the library's arguments for the event.
 */
export interface UWebSocketsEvents {
	open?(ws: WebSocket<UWebSocketsEvents>): void;
	message?(
		ws: WebSocket<UWebSocketsEvents>,
		message: ArrayBuffer,
		isBinary: boolean,
	): void;
	close?(
		ws: WebSocket<UWebSocketsEvents>,
		code: number,
		message: ArrayBuffer,
	): void;
	drain?(ws: WebSocket<UWebSocketsEvents>): void;
}

/**
 * Creates a behavior for the `ws()` of uWebSockets.js, for an app that has
 * WebSockets, from a route handler of `createUWebSocketsHandler()`:
 *
 * ```ts
 * const handle = createUWebSocketsHandler(app.createHandler());
 *
 * App()
 * 	.ws("/*", createUWebSocketsBehavior(handle))
 * 	.any("/*", handle)
 * 	.listen(3000, () => {});
 * ```
 *
 * An upgrade request goes to the behavior, which runs it as the route
 * would. The handler's response is written as usual, except for a response
 * whose body is marked with `UPGRADE`. Such a response is not written.
 * Instead, the behavior calls the body's `UPGRADE` function, which reads
 * the arguments of the library's `upgrade()` from `request.adapter.upgrade`.
 * The behavior then passes each event of the connection to the function of
 * the same name in the connection's user data.
 *
 * The library's limits belong to the behavior, so they are the same for
 * every connection that it accepts. They go in the second argument:
 * `maxPayloadLength` (16 KiB by default), `idleTimeout`, `maxBackpressure`,
 * `compression`, and the rest.
 */
export function createUWebSocketsBehavior(
	handle: (res: HttpResponse, req: HttpRequest) => void,
	limits: Omit<
		WebSocketBehavior<UWebSocketsEvents>,
		"upgrade" | "open" | "message" | "close" | "drain"
	> = {},
): WebSocketBehavior<UWebSocketsEvents> {
	return {
		...limits,
		upgrade(res, req, context) {
			// The request can be read until the first wait, and no longer.
			upgrades.set(res, {
				key: req.getHeader("sec-websocket-key"),
				protocol: req.getHeader("sec-websocket-protocol"),
				extensions: req.getHeader("sec-websocket-extensions"),
				context,
			});
			handle(res, req);
		},
		open(ws) {
			ws.getUserData().open?.(ws);
		},
		message(ws, message, isBinary) {
			ws.getUserData().message?.(ws, message, isBinary);
		},
		close(ws, code, message) {
			ws.getUserData().close?.(ws, code, message);
		},
		drain(ws) {
			ws.getUserData().drain?.(ws);
		},
	};
}

const BAD_REQUEST = "400 Bad Request";
const NOT_IMPLEMENTED = "501 Not Implemented";
const INTERNAL_SERVER_ERROR = "500 Internal Server Error";

// From this size on a body of a server that counts its requests is given to
// the library in the way that tells when all of it went out: see
// `sendWhole`. In characters for a string, which has no fewer bytes.
const LARGE = 64 * 1024;

// Writes a response. To be called where the library gathers what is
// written: inside its own call, or inside `cork()`.
//
// Nothing is written before all of the status and the headers was looked
// at, since what is written cannot be taken back: an error that is thrown
// here leaves a response that a bare 500 can still be written to.
function write(
	res: HttpResponse,
	request: UWebSocketsRequest,
	response: SerializedResponse,
	report: (error: unknown, ctx: BaseContext) => void,
	ctx: BaseContext,
): void {
	const own = response instanceof BartokResponse;
	if (own) {
		if (response.used) {
			throw new TypeError(
				"The response was already sent. A response can only be sent once: create a new one for each request.",
			);
		}
		response.used = true;
	}

	const body = response.body;
	const head = request.method === "HEAD";

	if (body === null || typeof body === "string" || body instanceof Uint8Array) {
		if (
			body !== null &&
			(typeof body === "string" ? body.length : body.byteLength) >= LARGE &&
			isCounted(request) &&
			!head &&
			!hasNoBody(response.status)
		) {
			writeHead(res, response, own, -1, false);
			sendWhole(res, request, body);
			return;
		}

		const length = writeHead(res, response, own, -1, false);
		finish(request);

		if (hasNoBody(response.status)) {
			// No length for a status that has no body, where `end()` would
			// write one that is zero. A 304 may say that of what it stands for.
			if (length >= 0 && response.status === 304) res.endWithoutBody(length);
			else res.endWithoutBody();
		} else if (head) {
			// The headers that a GET would get, and no body: the library
			// writes the length that it is told.
			res.endWithoutBody(
				length >= 0
					? length
					: body === null
						? 0
						: typeof body === "string"
							? Buffer.byteLength(body)
							: body.byteLength,
			);
		} else if (body === null) {
			res.end();
		} else {
			res.end(body);
		}
		return;
	}

	// A body that is sent over time says later what went wrong, and says
	// which request it was for. Only such a body pays for that.
	const tell = (error: unknown): void => report(error, ctx);

	const upgrade = (body as Partial<UpgradeBody>)[UPGRADE];
	if (upgrade) {
		handOver(res, request, upgrade, response, tell);
		return;
	}

	if (head || hasNoBody(response.status)) {
		const length = writeHead(res, response, own, -1, false);
		finish(request);
		discard(body, tell);
		if (length >= 0 && (head || response.status === 304)) {
			res.endWithoutBody(length);
		} else {
			res.endWithoutBody();
		}
		return;
	}

	// The body is asked for its first piece before anything is written, so
	// that one that fails at once can still be answered with a 500. That
	// is after the library's call has returned.
	const source = sourceOf(body, tell);
	leave(request);
	void pump(res, request, response, own, source, tell);
}

// Sends a large body that is there whole, for a server that counts its
// requests in flight.
//
// `end()` takes all of a body at once, and keeps what the client has not
// taken yet, without a word of when that has gone out: a server that
// closes its connections when its last request is over would cut such a
// body off. `tryEnd()` says whether all of it went, and what did not is
// given again when there is room, so the request is in flight until then.
function sendWhole(
	res: HttpResponse,
	request: UWebSocketsRequest,
	body: string | Uint8Array,
): void {
	// What is given again is given from where the library stopped, which it
	// says in bytes.
	const bytes = typeof body === "string" ? Buffer.from(body) : body;
	const total = bytes.byteLength;

	leave(request);
	finishLast(request);

	const start = res.getWriteOffset();
	if (res.tryEnd(bytes, total)[1]) {
		settle(request);
		return;
	}

	// A client that goes away now ends the wait: `leave` saw to that.
	res.onWritable((offset) => {
		const [taken, done] = res.tryEnd(bytes.subarray(offset - start), total);
		if (done) settle(request);
		return taken || done;
	});
}

// Gives the response of the library to a body that takes the connection
// over, and writes nothing of the response of Bartok.
function handOver(
	res: HttpResponse,
	request: UWebSocketsRequest,
	upgrade: Upgrade,
	response: SerializedResponse,
	tell: (error: unknown) => void,
): void {
	// From here the response is not this file's to touch.
	finish(request);

	if (!upgrades.has(res)) {
		// The request came by a route, where the library upgrades nothing.
		res.writeStatus(NOT_IMPLEMENTED).end();
		tell(
			new Error(
				'An upgrade request was not handled: it arrived at an HTTP route. Add app.ws("/*", createUWebSocketsBehavior(handle)) beside the route.',
			),
		);
		return;
	}

	try {
		const result = upgrade(request, response);
		if (result instanceof Promise) result.catch(tell);
	} catch (error) {
		// Nothing may have been written yet, or the connection may be the
		// function's by now: there is no telling, so nothing is written.
		tell(error);
		res.close();
	}
}

// The status and the headers, of which nothing is written before all of it
// was looked at. Gives the length that the response says it has, or
// `otherwise` when it says none, and -1 without either. That length is not
// written here: the library writes one itself, and would write a second.
//
// `ended` says that the body has ended with nothing: for a response that
// says a length, that is found before anything is written.
function writeHead(
	res: HttpResponse,
	response: SerializedResponse,
	own: boolean,
	otherwise: number,
	ended: boolean,
): number {
	const status = response.status;
	const statusText = response.statusText;
	// 200 is what the library writes when it is told nothing.
	const line =
		status !== 200 || statusText ? statusLine(status, statusText) : undefined;

	let length = otherwise;

	if (own) {
		const headers = (response as BartokResponse).peekHeaders();
		if (headers) {
			// Read the storage directly: no sorting and no iterator.
			const flat = headers.flat;
			for (let i = 0; i < flat.length; i += 2) {
				const name = flat[i]!;
				if (name === "content-length") length = lengthOf(flat[i + 1]!);
				else checkHeader(name, flat[i + 1]!);
			}
			if (ended && length > 0) throw endedEarly(0, length);

			if (line !== undefined) res.writeStatus(line);
			for (let i = 0; i < flat.length; i += 2) {
				const name = flat[i]!;
				if (name !== "content-length") res.writeHeader(name, flat[i + 1]!);
			}
		} else {
			const type = (response as BartokResponse).contentType;
			if (type !== undefined) checkHeader("content-type", type);
			if (ended && length > 0) throw endedEarly(0, length);

			if (line !== undefined) res.writeStatus(line);
			if (type !== undefined) res.writeHeader("content-type", type);
		}

		return length;
	}

	// Iteration gives each cookie by itself, under the same name. The
	// headers of a Fetch `Response` were checked when they were set; those
	// of anything else are checked here.
	const pairs = [...response.headers];
	const checked = response instanceof Response;
	for (const [name, value] of pairs) {
		if (name.toLowerCase() === "content-length") length = lengthOf(value);
		else if (!checked) checkHeader(name, value);
	}
	if (ended && length > 0) throw endedEarly(0, length);

	if (line !== undefined) res.writeStatus(line);
	for (const [name, value] of pairs) {
		if (name.toLowerCase() !== "content-length") res.writeHeader(name, value);
	}

	return length;
}

const endedEarly = (sent: number, total: number): Error =>
	new Error(
		`The response body ended after ${sent} bytes, and its content-length is ${total}`,
	);

// The status lines that were made, by status: the reason is looked up and
// joined once for each.
const STATUS_LINES: (string | undefined)[] = [];

function statusLine(status: number, statusText: string): string {
	if (!Number.isInteger(status) || status < 100 || status > 999) {
		throw new RangeError(
			`Invalid status code ${status}: it must be a whole number from 100 to 999`,
		);
	}

	if (statusText) {
		if (INVALID_VALUE.test(statusText)) {
			throw new TypeError(
				`Invalid character in a response's status text: ${JSON.stringify(statusText)}`,
			);
		}
		return status + " " + statusText;
	}

	return (STATUS_LINES[status] ??= status + " " + (STATUS_CODES[status] ?? ""));
}

// What HTTP lets a header's name and value be, which is what Node holds a
// response to. The library writes what it is given, a line break too: a
// value with one would be two headers, or a second response.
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
	return status === 204 || status === 304 || status < 200;
}

// A body that comes over time, in the one shape that the sender below
// reads. `cancel` tells it that nobody reads on, and is heard at once.
interface Source {
	next(): Promise<IteratorResult<Uint8Array>>;
	cancel(): void;
	/** Length of the body in bytes, when it is known in advance. */
	length?: number;
}

function sourceOf(
	body: AsyncIterable<Uint8Array>,
	tell: (error: unknown) => void,
): Source {
	let readable: Readable | undefined;
	let length: number | undefined;

	if (body instanceof Readable) {
		readable = body;
	} else if (body instanceof ReadableStream) {
		// Through a reader, and not as an iterable: an iterator that waits
		// for a piece cannot be told to stop until the piece has come.
		const reader = (body as ReadableStream<Uint8Array>).getReader();
		return {
			next: () => reader.read() as Promise<IteratorResult<Uint8Array>>,
			cancel: () => {
				reader.cancel().catch((error: unknown) => safely(tell, error));
			},
		};
	} else {
		// A file is read by a stream of the file system itself, and no
		// more of it than the response says, also when it has grown.
		const file = (body as Partial<FileBody>)[FILE];
		if (file) {
			readable = createReadStream(file.path, {
				start: file.start,
				end: file.end,
			});
			length = file.end - file.start + 1;
		}
	}

	if (readable) {
		const stream = readable;
		const iterator = stream[
			Symbol.asyncIterator
		]() as AsyncIterator<Uint8Array>;
		return {
			next: () => iterator.next(),
			cancel: () => {
				stream.destroy();
			},
			length,
		};
	}

	const iterator = body[Symbol.asyncIterator]();
	return {
		next: () => iterator.next(),
		cancel: () => {
			// A generator that waits hears of this when its piece has
			// come. One that is written by hand may give what is no promise.
			if (typeof iterator.return === "function") {
				Promise.resolve(iterator.return()).catch((error: unknown) =>
					safely(tell, error),
				);
			}
		},
	};
}

// Sends a body that comes over time.
//
// With a length, from the response's own header or from a file, the
// library is given the pieces as parts of a whole of that size, and writes
// the length itself. Without one the pieces go out in chunks.
async function pump(
	res: HttpResponse,
	request: UWebSocketsRequest,
	response: SerializedResponse,
	own: boolean,
	source: Source,
	tell: (error: unknown) => void,
): Promise<void> {
	// What is under way when the client goes away is woken, and the body
	// is told.
	let wake: (() => void) | undefined;
	// Not when it is the body that ended the connection, by failing or by
	// ending early: it has nothing to be told then, and one that failed
	// would give its error a second time.
	let closing = false;
	whenGone(request, () => {
		if (!closing) source.cancel();
		wake?.();
	});

	let next: Promise<IteratorResult<Uint8Array>> = source.next();
	let first: IteratorResult<Uint8Array>;
	try {
		first = await next;
	} catch (error) {
		failLater(res, request, error, tell);
		return;
	}

	if (isOver(request)) return;

	// The body of a Fetch `Response` is a stream also when the response was
	// made of a string or of bytes. One that ends after its first piece is
	// sent whole, with its length; it waits for that no longer than one
	// turn of the event loop.
	let whole = false;
	if (!own && !first.done) {
		next = source.next();
		// Until it is waited for, a failure of it is nobody's.
		next.catch(() => {});
		try {
			const second = await Promise.race([next, immediate()]);
			whole = second !== undefined && second.done === true;
		} catch (error) {
			failLater(res, request, error, tell);
			return;
		}

		if (isOver(request)) return;
	} else if (!first.done) {
		next = source.next();
		next.catch(() => {});
	}

	// The head, with the first piece. A status or a header that cannot be
	// sent is found here, where nothing was written yet.
	let total = -1;
	let sent = 0;
	let ok = true;
	let ended = false;
	let failed = false;

	// For a body with a length: a piece that the library did not take whole
	// is given again from where it stopped, when the library says that
	// there is room.
	let unsent: Uint8Array | undefined;
	let unsentAt = 0;

	const send = (chunk: Uint8Array): void => {
		if (total < 0) {
			ok = res.write(chunk);
			return;
		}

		// No more than the response said: what came after would be read as
		// the next response of the connection.
		if (sent + chunk.byteLength > total) {
			chunk = chunk.subarray(0, total - sent);
		}
		sent += chunk.byteLength;
		// The last piece may not be taken whole: the response is over for
		// the request, and in flight for a server that closes until all of
		// it went.
		const last = sent === total;
		if (last) finishLast(request);

		unsentAt = res.getWriteOffset();
		const [taken, done] = res.tryEnd(chunk, total);
		if (done) settle(request);
		ok = taken;
		ended = done;
		unsent = taken || done ? undefined : chunk;
	};

	res.cork(() => {
		try {
			total = writeHead(
				res,
				response,
				own,
				source.length ?? -1,
				first.done === true,
			);

			if (whole) {
				const all = (first as IteratorYieldResult<Uint8Array>).value;
				if (all.byteLength >= LARGE && isCounted(request)) {
					sendWhole(res, request, all);
				} else {
					finish(request);
					res.end(all);
				}
				ended = true;
			} else if (first.done) {
				finish(request);
				res.end();
				ended = true;
			} else if (total === 0) {
				finish(request);
				res.end();
				ended = true;
			} else {
				res.onWritable((offset) => {
					if (unsent) {
						const rest = unsent.subarray(offset - unsentAt);
						unsentAt = offset;
						const [taken, done] = res.tryEnd(rest, total);
						if (done) settle(request);
						ended = done;
						if (!taken && !done) {
							unsent = rest;
							return false;
						}
						unsent = undefined;
					}

					ok = true;
					wake?.();
					return true;
				});
				send(first.value);
			}
		} catch (error) {
			failed = true;
			fail(res, request, error, tell);
		}
	});

	if (failed || ended) {
		if (!first.done) source.cancel();
		return;
	}

	for (;;) {
		// The library has more than it could send: the body waits.
		if (!ok) {
			await new Promise<void>((resolve) => {
				wake = resolve;
			});
			wake = undefined;
			if (ended) break;
		}
		if (isOver(request)) return;

		let result: IteratorResult<Uint8Array>;
		try {
			result = await next;
		} catch (error) {
			// The status is sent: all that is left is a connection that
			// breaks, so that the client does not take what it has for the
			// whole.
			if (!isOver(request)) {
				closing = true;
				res.close();
			}
			safely(tell, error);
			return;
		}

		if (isOver(request)) return;

		if (result.done) {
			if (total >= 0) {
				// Ended as it is, the next response would be read as the
				// rest of this one.
				closing = true;
				res.close();
				safely(tell, endedEarly(sent, total));
				return;
			}

			res.cork(() => {
				finish(request);
				res.end();
			});
			return;
		}

		const chunk = result.value;
		res.cork(() => send(chunk));
		if (ended) break;

		next = source.next();
		next.catch(() => {});
	}

	// All of the bytes that the response said are sent. A body that has
	// more is told that nobody reads on.
	source.cancel();
}

const immediate = (): Promise<undefined> =>
	new Promise((resolve) => {
		setImmediate(resolve, undefined);
	});

// Lets the source of a body know that nobody is going to read it. What it
// throws at that is reported.
function discard(
	body: SerializedResponse["body"],
	tell: (error: unknown) => void,
): void {
	if (body === null || typeof body === "string" || body instanceof Uint8Array) {
		return;
	}

	let told: Promise<unknown> | undefined;
	if (body instanceof Readable) {
		body.destroy();
	} else if (body instanceof ReadableStream) {
		told = body.cancel();
	} else {
		// A generator that has not started is finished by this without
		// running any of its code. An iterable that is no iterator has not
		// begun anything: a file is one, and is not opened.
		const iterator = body as Partial<AsyncIterator<Uint8Array>>;
		if (typeof iterator.return === "function") {
			told = Promise.resolve(iterator.return());
		}
	}

	told?.catch((error: unknown) => safely(tell, error));
}

function safely(tell: (error: unknown) => void, error: unknown): void {
	try {
		tell(error);
	} catch {
		// Nothing sensible is left to do with an error from the reporter.
	}
}

// A bare 500 in place of a response of which nothing was written, with the
// error reported. To be called where `write` is.
function fail(
	res: HttpResponse,
	request: UWebSocketsRequest,
	error: unknown,
	tell: (error: unknown) => void,
): void {
	safely(tell, error);
	if (isOver(request)) return;

	finish(request);
	res.writeStatus(INTERNAL_SERVER_ERROR).end();
}

// The same from outside of the library's call.
function failLater(
	res: HttpResponse,
	request: UWebSocketsRequest,
	error: unknown,
	tell: (error: unknown) => void,
): void {
	if (isOver(request)) {
		safely(tell, error);
		return;
	}

	res.cork(() => fail(res, request, error, tell));
}
