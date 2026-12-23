import { createReadStream } from "node:fs";
import {
	ServerResponse,
	validateHeaderValue,
	type IncomingMessage,
} from "node:http";
import type { Socket } from "node:net";
import { Readable, type Duplex } from "node:stream";
import { pipeline as pipelineAsync } from "node:stream/promises";
import { printError, type Handler } from "../composer.ts";
import {
	behindProxy,
	createForwarding,
	type ListenerForwardingOptions,
} from "../forwarding.ts";
import type { ResponseHeaders } from "../headers.ts";
import type { BaseContext, RequestOwner } from "../request.ts";
import {
	BartokResponse,
	FILE,
	type FileBody,
	type FileSource,
	type SerializedResponse,
	type Upgrade,
	type UpgradeBody,
	UPGRADE,
} from "../response.ts";
import {
	runMiddleware,
	type NodeMiddlewareList,
	type NodeMiddlewareOption,
} from "./node-middleware-stack.ts";
import {
	NodeRequest,
	upgrades,
	type NodeIncoming,
	type NodeOutgoing,
} from "./node-request.ts";

/**
 * Turns a handler into a listener for `node:http`, `node:https` and
 * `node:http2` servers.
 *
 * It has no server of its own: `serve()` has, with a way to close it. Here
 * the promises of `waitUntil` go to the option of that name, and to nobody
 * without it.
 */
export function createNodeListener(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: NodeListenerOptions = {},
): (req: NodeIncoming, res: NodeOutgoing) => void {
	// With middleware it is another listener, so that this one pays nothing
	// for a place that it does not have.
	const middleware = options.middleware;
	if (middleware) {
		const lists = Array.isArray(middleware)
			? { before: middleware as NodeMiddlewareList }
			: (middleware as Exclude<NodeMiddlewareOption, NodeMiddlewareList>);
		const before = lists.before ?? [];
		const after = lists.after ?? [];
		if (before.length + after.length > 0) {
			return createListenerWithMiddleware(handler, options, before, after);
		}
	}

	// An error goes to one place. What goes wrong in a run: to the handler's
	// own `onUnhandledError`, and to the one here when the handler has
	// none. What goes wrong here, while a response is made and sent, and
	// what a request reports: the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const owner: RequestOwner = {
		waitUntil: options.waitUntil ?? (() => {}),
		reportError: (error, request) => report(error, { request }),
		handler,
		closingSignal: options.closingSignal,
	};

	const lazyAbort = options.lazyAbort === true;

	// Behind a proxy the requests are of a class that says what the proxy
	// says. Which it is is settled here, once.
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(NodeRequest, forwarding)
		: NodeRequest;

	// Filling a prepared context is the fastest way in. The handler has to
	// know for it which keys come from here.
	handler.prepare(["request"]);

	return (req, res) => {
		const request = RequestClass.create(req, res, owner, lazyAbort);
		if (!request) {
			res.statusCode = 400;
			res.end();
			return;
		}

		const ctx = handler.createContext();
		ctx.request = request;

		// The composer turns every error into a response. What can still throw
		// is writing one: the platform checks header names and values here.
		try {
			const result = handler.run(ctx, own);

			if (result instanceof Promise) {
				// One `then` with both, and not a `catch` after it, which
				// would be one more promise for every request that waits.
				result.then(
					(response) => {
						// With `lazyAbort` nothing listens, and a response that has
						// been ended no longer says whether the client had left
						// before. So it is looked at now, and the request keeps
						// what it sees. A response that is at hand at once needs no
						// look: nothing can have happened since the request came.
						if (lazyAbort) void request.aborted;
						try {
							write(res as ServerResponse, response, report, ctx);
						} catch (error) {
							fail(res as ServerResponse, error, (e) => report(e, ctx));
						}
					},
					(error: unknown) => {
						fail(res as ServerResponse, error, (e) => report(e, ctx));
					},
				);
			} else {
				write(res as ServerResponse, result, report, ctx);
			}
		} catch (error) {
			fail(res as ServerResponse, error, (e) => report(e, ctx));
		}
	};
}

/**
 * Turns a handler into a middleware for Express, Connect and what takes
 * theirs: a listener with a third argument, `next`.
 *
 * ```ts
 * const server = express();
 * server.use(createNodeMiddleware(app.createHandler()));
 * server.use(express.static("public"));
 * ```
 *
 * **A request that no route takes goes to `next()`**, where the listener
 * would answer with the plain 404, 405 or 400. What a route answers is
 * sent, whatever its status, and so is what `onNoRoute` answers: only
 * the answer that the app gives by itself is handed on.
 *
 * **An error that nothing handled goes to `next(error)`**, where the
 * listener would answer with the plain 500: what was thrown and answered
 * by no `onError` hook. So the error handlers of Express hear of it, and
 * the development server of Vite shows it. It is not printed here as
 * well; an `onUnhandledError` that was given, here or to the handler,
 * is still told.
 *
 * Everything else is as in {@link createNodeListener}.
 */
export function createNodeMiddleware(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: Omit<NodeListenerOptions, "middleware"> = {},
): (
	req: NodeIncoming,
	res: NodeOutgoing,
	next: (error?: unknown) => void,
) => void {
	return nodeMiddleware(handler, options, false);
}

// The middleware, for an app of somebody else or, with `inside`, for the
// listener that has middleware of its own around it. There the plain answer
// of a request that no route takes is not lost: `next` is given what
// writes it, for when nothing after the app answers. And an error that
// nothing handled is not handed on: it is reported and answered as the
// listener does it.
function nodeMiddleware(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: Omit<NodeListenerOptions, "middleware">,
	inside: boolean,
): (
	req: NodeIncoming,
	res: NodeOutgoing,
	next: (error?: unknown, plain?: () => void) => void,
) => void {
	// As in the listener, and written out again: the listener is not to pay
	// for a `next` that it does not have.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const owner: RequestOwner = {
		waitUntil: options.waitUntil ?? (() => {}),
		reportError: (error, request) => report(error, { request }),
		handler,
		closingSignal: options.closingSignal,
	};

	const lazyAbort = options.lazyAbort === true;

	// Whether what a run reports would only be printed. An error that is
	// handed to `next` is then not printed here as well: who gets it does
	// that.
	const printing = !inside && !own && !handler.onUnhandledError;

	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(NodeRequest, forwarding)
		: NodeRequest;

	handler.prepare(["request"]);

	return (req, res, next) => {
		const request = RequestClass.create(req, res, owner, lazyAbort);
		if (!request) {
			res.statusCode = 400;
			res.end();
			return;
		}

		const ctx = handler.createContext();
		ctx.request = request;

		// What the run reported and is not printed yet: until it has
		// answered, it is not known which of it is handed on.
		let held: unknown[] | undefined;
		let answered = false;
		const hold = printing
			? (error: unknown): void => {
					if (answered) {
						printError(error);
					} else {
						(held ??= []).push(error);
					}
				}
			: own;

		// Prints what was held, but for the error that was handed on.
		const release = (handedOn: boolean, thrown?: unknown): void => {
			answered = true;
			if (!held) return;

			for (const error of held) {
				if (handedOn && error === thrown) {
					handedOn = false;
				} else {
					printError(error);
				}
			}
			held = undefined;
		};

		const answer = (response: SerializedResponse): void => {
			if (response instanceof BartokResponse) {
				if (response.noRoute) {
					release(false);
					if (inside) {
						next(undefined, () => {
							try {
								write(res as ServerResponse, response, report, ctx);
							} catch (error) {
								failed(error);
							}
						});
					} else {
						next();
					}
					return;
				}

				if (response.unhandled && !inside) {
					release(true, response.thrown);
					next(response.thrown);
					return;
				}
			}

			release(false);
			write(res as ServerResponse, response, report, ctx);
		};

		// For what leaves no response to send, and nothing to hand on.
		const failed = (error: unknown): void => {
			release(false);
			fail(res as ServerResponse, error, (e) => report(e, ctx));
		};

		try {
			const result = handler.run(ctx, hold);

			if (result instanceof Promise) {
				result.then((response) => {
					if (lazyAbort) void request.aborted;
					try {
						answer(response);
					} catch (error) {
						failed(error);
					}
				}, failed);
			} else {
				answer(result);
			}
		} catch (error) {
			failed(error);
		}
	};
}

/**
 * Turns a handler into a listener for the `upgrade` event of a
 * `node:http` or `node:https` server, which is where Node sends a request
 * that asks for another protocol, such as a WebSocket, when somebody
 * listens there:
 *
 * ```ts
 * const handler = app.createHandler();
 * const server = createServer(
 * 	{
 * 		shouldUpgradeCallback: (req) =>
 * 			req.headers.upgrade?.toLowerCase() === "websocket",
 * 	},
 * 	createNodeListener(handler),
 * );
 * server.on("upgrade", createNodeUpgradeListener(handler));
 * ```
 *
 * The request runs as any other, with the adapter of any other. Node has
 * no response for it, so one is made here: what the handler answers is
 * written as it always is, and the connection is closed after it. The
 * exception is a response whose body is marked with `UPGRADE`: nothing of
 * it is written, and the function of the mark is called, which finds the
 * connection in the `upgrade` of the request's `adapter`.
 *
 * Nothing reads the connection while the handler runs, so a client that
 * leaves meanwhile is not seen to: the request is not aborted, and who
 * takes the connection finds it gone.
 *
 * Without `shouldUpgradeCallback` every request that asks for an upgrade
 * comes here, and not only those for a WebSocket: one with a body, which
 * some clients send when they ask for HTTP/2, comes without it. `serve()`
 * does both.
 *
 * The options are those of {@link createNodeListener}, and should be the
 * same.
 */
export function createNodeUpgradeListener(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: NodeListenerOptions = {},
): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
	// Without the middleware: a request for another protocol has no
	// response of Node's for one to wrap.
	const listener = createNodeListener(
		handler,
		options.middleware ? { ...options, middleware: undefined } : options,
	);

	return (req, socket, head) => {
		// Node has taken its own listeners off the connection. Without one
		// an error of the connection would be thrown at the process.
		socket.on("error", destroyOnError);

		const res = new ServerResponse(req);
		res.assignSocket(socket as Socket);
		// The connection is nobody's when the response is written: Node has
		// let go of it, so it is closed here.
		res.shouldKeepAlive = false;
		res.once("finish", () => {
			(socket as Socket).destroySoon();
		});

		upgrades.set(res, { socket, head });
		listener(req, res);
	};
}

function destroyOnError(this: Duplex): void {
	this.destroy();
}

// The listener of a server that has middleware: the list before the app,
// the app, and the list after it, which gets what no route takes.
function createListenerWithMiddleware(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: NodeListenerOptions,
	before: NodeMiddlewareList,
	after: NodeMiddlewareList,
): (req: NodeIncoming, res: NodeOutgoing) => void {
	const app = nodeMiddleware(handler, options, true);

	const report: (error: unknown, ctx: BaseContext) => void =
		options.onUnhandledError ?? handler.onUnhandledError ?? printError;

	// For an error of a middleware, which is reported with a request as
	// every error is: one is made for it then, and listens to nothing.
	const owner: RequestOwner = {
		waitUntil: options.waitUntil ?? (() => {}),
		reportError: (error, request) => report(error, { request }),
		handler,
		closingSignal: options.closingSignal,
	};
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(NodeRequest, forwarding)
		: NodeRequest;

	const tell = (req: NodeIncoming, res: NodeOutgoing, error: unknown): void => {
		try {
			const request = RequestClass.create(req, res, owner, true);
			if (request) {
				report(error, { request });
			} else {
				printError(error);
			}
		} catch {
			// Nothing sensible is left to do with an error from the reporter.
		}
	};

	return (req, res) => {
		const late = (error: unknown) => tell(req, res, error);

		// What the lists come to when nothing has answered: the error that
		// no middleware took, the plain answer of the app, or nothing at all,
		// when a middleware took an error and passed the request on.
		const end = (error: unknown, plain?: () => void): void => {
			if (error != null) {
				tell(req, res, error);
				if (res.headersSent) {
					// What was sent of the response cannot be taken back, and
					// is not to look whole.
					res.destroy();
				} else {
					fail(res as ServerResponse, error, noReport);
				}
			} else if (plain) {
				plain();
			} else {
				fail404(res as ServerResponse);
			}
		};

		runMiddleware(
			before,
			req as IncomingMessage,
			res as ServerResponse,
			undefined,
			(error) => {
				if (error != null) {
					// The app is passed by, as any middleware is that is not for
					// errors.
					runMiddleware(
						after,
						req as IncomingMessage,
						res as ServerResponse,
						error,
						end,
						late,
					);
					return;
				}

				// What compresses gives the response a `flush()`, and holds
				// what it is given until then, or until it has enough.
				if (typeof (res as Flushable).flush === "function") {
					flushAfterEveryWrite(res as ServerResponse & Flushable);
				}

				app(req, res, (_error, plain) => {
					if (after.length === 0) {
						end(undefined, plain);
						return;
					}

					runMiddleware(
						after,
						req as IncomingMessage,
						res as ServerResponse,
						undefined,
						(error) => end(error, plain),
						late,
					);
				});
			},
			late,
		);
	};
}

interface Flushable {
	flush?(): void;
}

// A body that comes in pieces is written piece by piece, and each is to
// reach the client when it is written: an event, above all. A body that
// is there whole is ended with, and needs nothing.
function flushAfterEveryWrite(res: ServerResponse & Flushable): void {
	const write = res.write as (...args: unknown[]) => boolean;
	res.write = function (this: ServerResponse & Flushable, ...args: unknown[]) {
		const taken = write.apply(this, args);
		this.flush!();
		return taken;
	} as ServerResponse["write"];
}

function noReport(): void {}

// For a request that an error middleware passed on without an answer.
function fail404(res: ServerResponse): void {
	if (!res.headersSent) {
		res.setHeader("content-length", 0);
		res.statusCode = 404;
	}
	if (!res.writableEnded) res.end();
}

export interface NodeListenerOptions extends ListenerForwardingOptions {
	/**
	 * Middleware of Node, as Connect and Express have them, around the app:
	 * a list that runs before it, or `{ before, after }`.
	 *
	 * ```ts
	 * serve(app, { middleware: [compression()] });
	 * ```
	 *
	 * - **Before the app**, each is called in turn with Node's request and
	 *   response and a `next`. One that answers ends the request there,
	 *   and the app is not asked. One that wraps the response, as what
	 *   compresses does, sees everything that the app writes.
	 * - **After the app** come the requests that no route takes, in place
	 *   of the app's plain 404, 405 or 400: for a server of static files,
	 *   say. That plain answer is sent when they all call `next` too.
	 * - **An error** of a middleware (what it throws, what a promise of it
	 *   rejects with, what it gives to `next`) goes to the next middleware
	 *   for errors, in either list: one with four parameters, given through
	 *   `errorMiddleware()`. The app is passed by. Without one that takes it, it is reported as an error
	 *   that left no response (`onUnhandledError`) and answered with a bare
	 *   500. What goes wrong in the app is the app's, as without
	 *   middleware: no middleware for errors hears of it.
	 *
	 * What a middleware leaves on Node's request is to be found there:
	 * `ctx.request.adapter.req`. One that reads the body takes it from the
	 * app's parsers. A response that has a `flush()`, which what compresses
	 * gives it, is flushed after every piece of a body that comes in
	 * pieces, so that an event reaches its client when it is sent.
	 *
	 * A request for an upgrade, such as a WebSocket's, does not pass
	 * through them. On an HTTP/2 server they get what Node has there in
	 * place of a request and a response of HTTP/1, which not every
	 * middleware takes.
	 *
	 * Without the option, the listener is the one that knows nothing of it.
	 */
	middleware?: NodeMiddlewareOption;
	/**
	 * Attaches no listeners to notice a client going away. `request.aborted`
	 * is then read from the response's state, and the listeners are attached
	 * only when `request.abortSignal` is first read. This saved about 2
	 * percent under load in measurements.
	 *
	 * The cost: a signal that is first read after the client went away has
	 * the default reason, not the original error. Off by default.
	 *
	 * A client that leaves after the response was ended is not an abort, with
	 * the option or without it.
	 */
	lazyAbort?: boolean;
	/**
	 * Receives an error that left no response to send, such as a header that
	 * the platform refused or a body that failed while it was sent, and the
	 * errors that are reported for a request, with the context of the
	 * request.
	 *
	 * Without it they go to the `onUnhandledError` that the handler was made
	 * with, and are printed with `console.error` when it has none. And when
	 * the handler has none, this one is given what goes wrong in a run as
	 * well: so one of the two is enough to hear of everything.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
	/**
	 * Receives each promise that a request is given with `waitUntil()`, so
	 * that who runs the server can wait for them before it ends. They never
	 * reject. Without it nobody keeps track of them. `serve()` gives this
	 * itself.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * What a request has as its `closingSignal`: a signal that is aborted
	 * when the server starts to close. `serve()` gives this itself.
	 */
	closingSignal?: AbortSignal;
}

function write(
	res: ServerResponse,
	response: SerializedResponse,
	report: (error: unknown, ctx: BaseContext) => void,
	ctx: BaseContext,
): void {
	// On HTTP/2 Node leaves out a header whose value cannot be sent (one
	// with a CR or an LF in it), and says nothing: the response goes without
	// it. On HTTP/1 it throws, and the response is a 500. So the values are
	// looked at here first, by what HTTP/1 looks at them with.
	if (res.req.httpVersionMajor === 2) {
		const headers =
			response instanceof BartokResponse
				? response.peekHeaders()
				: response.headers;
		if (headers) {
			for (const [name, value] of headers) validateHeaderValue(name, value);
		}
	}

	res.statusCode = response.status;
	if (response.statusText) res.statusMessage = response.statusText;

	if (response instanceof BartokResponse) {
		if (response.used) {
			throw new TypeError(
				"The response was already sent. A response can only be sent once: create a new one for each request.",
			);
		}
		response.used = true;

		const headers = response.peekHeaders();
		if (headers) {
			// Read the storage directly: no sorting and no iterator.
			const flat = headers.flat;
			let cookies: string[] | undefined;
			for (let i = 0; i < flat.length; i += 2) {
				const name = flat[i]!;
				if (name === "set-cookie") {
					(cookies ??= []).push(flat[i + 1]!);
				} else {
					res.setHeader(name, flat[i + 1]!);
				}
			}
			if (cookies) res.setHeader("set-cookie", cookies);
		} else if (response.contentType !== undefined) {
			res.setHeader("content-type", response.contentType);
		}
	} else {
		writeHeaders(res, response.headers);
	}

	const body = response.body;
	if (body === null) {
		res.end();
	} else if (res.req.method === "HEAD") {
		// The headers that a GET would get, and no body.
		if (typeof body === "string") {
			if (!res.hasHeader("content-length")) {
				res.setHeader("content-length", Buffer.byteLength(body));
			}
		} else if (body instanceof Uint8Array) {
			if (!res.hasHeader("content-length")) {
				res.setHeader("content-length", body.byteLength);
			}
		} else {
			discard(body, (error) => report(error, ctx));
		}
		res.end();
	} else if (typeof body === "string" || body instanceof Uint8Array) {
		res.end(body);
	} else {
		// A body that is sent over time says later what went wrong, and says
		// which request it was for. Only such a body pays for that.
		const tell = (error: unknown): void => report(error, ctx);

		// The client may have left while the handler ran. A pipeline to a
		// response that is gone is an error on Node 24 and later, and one
		// that leaves its source as it is: a file open, a stream that nobody
		// ends. So the body is told here, and nothing is opened for it.
		//
		// The socket is asked too, for Node 22: it does not destroy a
		// response that has no socket yet when the connection goes, which is
		// one that waits for the response before it on the connection.
		if (res.destroyed || res.req.socket.destroyed) {
			discard(body, tell);
			return;
		}

		let readable: Readable;
		if (body instanceof Readable) {
			readable = body;
		} else if (body instanceof ReadableStream) {
			if (!(response instanceof BartokResponse)) {
				writeWebBody(res, body as ReadableStream<Uint8Array>, tell);
				return;
			}

			let reader: ReadableStreamDefaultReader<Uint8Array>;
			try {
				reader = (body as ReadableStream<Uint8Array>).getReader();
			} catch (error) {
				// A body that something else reads, or has read.
				bodyFailed(res, error as NodeJS.ErrnoException, tell);
				return;
			}

			writeReader(res, reader, tell);
			return;
		} else {
			const upgrade = (body as Partial<UpgradeBody>)[UPGRADE];
			if (upgrade) {
				handOver(res, upgrade, response, ctx, tell);
				return;
			}

			const source = (body as Partial<FileBody>)[FILE];
			if (source) {
				writeFile(res, source, tell);
				return;
			}

			readable = Readable.from(body);
		}

		writeStream(res, readable, tell);
	}
}

// Gives the connection to a body that takes it over, and writes nothing
// of the response.
function handOver(
	res: ServerResponse,
	upgrade: Upgrade,
	response: SerializedResponse,
	ctx: BaseContext,
	tell: (error: unknown) => void,
): void {
	const given = upgrades.get(res);
	if (!given) {
		// The request came as any other, so Node still has the connection
		// and reads it as HTTP: nothing else can be spoken on it. What was
		// set for the response that is not sent is taken back.
		for (const name of res.getHeaderNames()) res.removeHeader(name);
		res.statusCode = 501;
		res.statusMessage = "";
		res.end();
		tell(
			new Error(
				'An upgrade request was not handled: the server has no "upgrade" listener. Add server.on("upgrade", createNodeUpgradeListener(handler)), or use serve().',
			),
		);
		return;
	}

	const socket = given.socket;
	// The response lets go of the connection, and this file of its errors:
	// who takes the connection listens for its own.
	res.detachSocket(socket as Socket);
	socket.off("error", destroyOnError);

	try {
		const result = upgrade(ctx.request, response);
		if (result instanceof Promise) {
			result.catch((error: unknown) => {
				socket.destroy();
				tell(error);
			});
		}
	} catch (error) {
		socket.destroy();
		tell(error);
	}
}

// Sends the body of a Fetch `Response`, which is a stream also when the
// response was made of a string or of bytes. Sent as a stream, such a body
// goes out in chunks without a length and in two writes, which is most of
// what answering with a `Response` costs on Node.
//
// So the stream is asked for two chunks. One that ends after its first, as
// that of a string does, is sent whole, with its length. Any other goes on
// as a stream, and its first chunk waits for the second no longer than one
// turn of the event loop.
function writeWebBody(
	res: ServerResponse,
	body: ReadableStream<Uint8Array>,
	report: (error: unknown) => void,
): void {
	let reader: ReadableStreamDefaultReader<Uint8Array>;
	try {
		reader = body.getReader();
	} catch (error) {
		// A body that something else reads, or has read.
		bodyFailed(res, error as NodeJS.ErrnoException, report);
		return;
	}

	reader.read().then(
		(first) => {
			if (first.done) {
				res.end();
				return;
			}

			const second = reader.read();
			let decided = false;

			const asStream = () => {
				decided = true;
				if (res.destroyed || res.req.socket.destroyed) {
					// The reads that are under way fail with the reason, which
					// is nobody's error.
					second.catch(() => {});
					discard(body, report, reader);
					return;
				}

				writeReader(res, reader, report, first.value, second);
			};

			const waiting = setImmediate(asStream);

			second.then(
				(next) => {
					if (decided) return;
					clearImmediate(waiting);

					if (!next.done) {
						asStream();
						return;
					}

					decided = true;
					try {
						res.end(first.value);
					} catch (error) {
						bodyFailed(res, error as NodeJS.ErrnoException, report);
					}
				},
				(error: NodeJS.ErrnoException) => {
					// Nothing was sent, so the response can still say that
					// it failed.
					if (decided) return;
					decided = true;
					clearImmediate(waiting);
					bodyFailed(res, error, report);
				},
			);
		},
		(error: NodeJS.ErrnoException) => {
			bodyFailed(res, error, report);
		},
	);
}

// Sends a web stream that is read through a reader, without a stream of
// Node between them: what is read is written, for as long as the response
// takes more, and then again when it has drained. A chunk that was read
// already can be given, and a read that is under way, whose chunk comes
// next.
//
// Chunks that are all there are read one after the other within a turn of
// the event loop, and Node sends what is written within a turn together.
//
// A stream of Node over the reader, piped to the response, costs about
// 5 µs more for each response: 41,600 responses of one chunk a second
// where this gives 52,600, and 25,600 against 28,200 for a stream as a
// page that is rendered makes it. `Readable.fromWeb` is no faster
// than that for chunks that come over time, and reads a chunk for each
// turn, so chunks that are all there go out in a write each: 10,000
// responses of 16 chunks a second where this gives 42,000.
function writeReader(
	res: ServerResponse,
	reader: ReadableStreamDefaultReader<Uint8Array>,
	report: (error: unknown) => void,
	first?: Uint8Array,
	pending?: ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>,
): void {
	// Whether the body has ended or failed, or the client has gone.
	let over = false;

	const tell = (error: unknown): void => {
		try {
			report(error);
		} catch {
			// Nothing sensible is left to do with an error from the reporter.
		}
	};

	const unwatch = (): void => {
		res.off("close", onClose);
		res.off("drain", onDrain);
		socket?.off("close", onClose);
	};

	// The client went away before the end, which is no error: the source
	// is told at once.
	const onClose = (): void => {
		if (over) return;
		over = true;
		unwatch();
		reader.cancel().catch(tell);
		// For Node 22: a response that has no socket yet is not closed
		// with its connection.
		if (!res.destroyed) res.destroy();
	};

	const onDrain = (): void => {
		if (!over) reader.read().then(onChunk, onError);
	};

	const write = (chunk: Uint8Array): boolean => {
		try {
			return res.write(chunk);
		} catch (error) {
			// What is no bytes and no string.
			over = true;
			unwatch();
			reader.cancel(error).catch(tell);
			bodyFailed(res, error as NodeJS.ErrnoException, report);
			return false;
		}
	};

	const onChunk = (
		result: Awaited<
			ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>
		>,
	): void => {
		if (over) return;
		if (result.done) {
			over = true;
			unwatch();
			res.end();
		} else if (write(result.value)) {
			reader.read().then(onChunk, onError);
		} else if (!over) {
			res.once("drain", onDrain);
		}
	};

	const onError = (error: NodeJS.ErrnoException): void => {
		// A read that fails because the stream was told to stop.
		if (over) return;
		over = true;
		unwatch();
		bodyFailed(res, error, report);
	};

	// For Node 22: see `destroyWithConnection`.
	const socket = res.socket ? undefined : res.req.socket;
	socket?.once("close", onClose);
	res.once("close", onClose);
	res.on("error", (error) => {
		if (!over) {
			over = true;
			unwatch();
			reader.cancel(error).catch(tell);
		}

		tell(error);
	});

	// The chunk after the first is read already, or about to be: it is
	// written whatever the response says to the first, and the response is
	// waited for after that.
	if (first !== undefined) {
		write(first);
		if (over) {
			// The read that is under way fails with the reason, which is
			// nobody's error.
			pending?.catch(() => {});
			return;
		}
	}

	(pending ?? reader.read()).then(onChunk, onError);
}

// Sends a body that is a stream.
//
// With a pipe and not with a pipeline, for two reasons. A pipeline destroys
// the response when the body fails, and a body that fails before anything
// was sent can still be answered. And a pipeline is slower: it gave 29,000
// small streamed responses a second where this gives 37,000.
function writeStream(
	res: ServerResponse,
	readable: Readable,
	report: (error: unknown) => void,
): void {
	// One that was over before it was asked for: no event is going to say
	// so. One that was read to its end has nothing left to send.
	if (readable.readableEnded && !readable.errored) {
		res.end();
		return;
	}
	if (readable.destroyed) {
		bodyFailed(
			res,
			readable.errored ??
				new Error("The response body was destroyed before it was sent"),
			report,
		);
		return;
	}

	const unwatch = destroyWithConnection(res, readable);
	let over = false;

	readable.once("end", () => {
		over = true;
		unwatch?.();
		res.end();
	});

	readable.on("error", (error: NodeJS.ErrnoException) => {
		if (over) {
			// It has nothing to do with the response any more, which is
			// whole or gone: such as a body that fails when it is told that
			// the client went away.
			try {
				report(error);
			} catch {
				// Nothing sensible is left to do with an error from the
				// reporter.
			}
			return;
		}

		over = true;
		unwatch?.();
		bodyFailed(res, error, report);
	});

	// Destroyed with no error and before its end, by the program or with the
	// connection (see `destroyWithConnection`): the response is not going to
	// be whole.
	readable.once("close", () => {
		if (over) return;
		over = true;
		unwatch?.();
		res.destroy();
	});

	// The client went away before the end, which is no error: the body is
	// told by being destroyed.
	res.once("close", () => {
		if (over) return;
		over = true;
		unwatch?.();
		readable.destroy();
	});

	// A pipe gives an error of what it writes to back to it when nobody
	// listens for one, which would end the process.
	res.on("error", (error) => {
		if (!over) {
			over = true;
			unwatch?.();
			readable.destroy();
		}

		try {
			report(error);
		} catch {
			// Nothing sensible is left to do with an error from the reporter.
		}
	});

	// The response is ended above, at the end of the body.
	readable.pipe(res, { end: false });
}

// The body of a response failed, or the client went away before its end.
function bodyFailed(
	res: ServerResponse,
	error: NodeJS.ErrnoException,
	report: (error: unknown) => void,
): void {
	// A client that goes away before the end of a file is no error: the file
	// is told by being destroyed, which is what its pipeline has done.
	if (error.code === "ERR_STREAM_PREMATURE_CLOSE") {
		res.destroy();
		return;
	}

	// Node sends the headers with the first of the body. So while none of
	// it was sent, the response can still say that it failed.
	if (!res.headersSent && !res.destroyed) {
		fail(res, error, report);
		return;
	}

	// The status is sent: all that is left is a connection that breaks, so
	// that the client does not take what it has for the whole.
	res.destroy();
	try {
		report(error);
	} catch {
		// Nothing sensible is left to do with an error from the reporter.
	}
}

// Lets the source of a body know that nobody is going to read it. What it
// throws at that is reported: left alone, a web stream whose `cancel`
// fails would end the process.
function discard(
	body: AsyncIterable<Uint8Array>,
	report: (error: unknown) => void,
	reader?: ReadableStreamDefaultReader<Uint8Array>,
): void {
	let told: Promise<unknown> | undefined;
	if (body instanceof Readable) {
		body.destroy();
	} else if (body instanceof ReadableStream) {
		// A stream that is being read is told through its reader.
		told = reader ? reader.cancel() : body.cancel();
	} else {
		// A generator that has not started is finished by this without
		// running any of its code. An iterable that is no iterator has not
		// begun anything: a file is one, and is not opened.
		const iterator = body as Partial<AsyncIterator<Uint8Array>>;
		if (typeof iterator.return === "function") {
			// One that is written by hand may give what is no promise.
			told = Promise.resolve(iterator.return());
		}
	}

	told?.catch((error: unknown) => {
		try {
			report(error);
		} catch {
			// Nothing sensible is left to do with an error from the reporter.
		}
	});
}

// Sends a file, or a part of one, by a stream of the file system itself and
// not through the body's iterator.
//
// The response has said how many bytes come, and Node does not hold a
// response to that. So no more than those are read, also when the file has
// grown: what came after them would be read as the next response of the
// connection. And a file that ends before them takes the connection with
// it: ended as it is, the next response would be read as the rest of this
// one.
function writeFile(
	res: ServerResponse,
	source: FileSource,
	report: (error: unknown) => void,
): void {
	const { path, start, end } = source;
	const length = end - start + 1;
	const file = createReadStream(path, { start, end });
	const unwatch = destroyWithConnection(res, file);

	// The response is ended here and not by the pipeline, once it is known
	// that all of it was there. Only the pipeline with a promise can be
	// told so.
	pipelineAsync(file, res, { end: false })
		.then(() => {
			unwatch?.();
			if (file.bytesRead === length) {
				res.end();
				return;
			}

			throw new Error(
				`The file ended before all ${length} bytes of its response were read: ${path}`,
			);
		})
		.catch((error: NodeJS.ErrnoException) => {
			unwatch?.();
			// A file that cannot be opened, or that has none of the bytes, is
			// answered with a 500: nothing was sent.
			bodyFailed(res, error, report);
		});
}

// For Node 22, and to go when it is no longer supported. A response that
// waits for the response before it on the connection (the requests were
// pipelined) has no socket yet, and Node 22 does not close such a response
// when the connection goes. A pipeline to it would then wait without end,
// with its source open. So the source is destroyed with the connection,
// which ends the pipeline. Gives what takes the listener off again, and
// nothing for a response that has its socket: that one is closed by Node.
function destroyWithConnection(
	res: ServerResponse,
	source: Readable,
): (() => void) | undefined {
	if (res.socket) return undefined;

	const socket = res.req.socket;
	const onClose = () => source.destroy();
	socket.once("close", onClose);
	return () => socket.off("close", onClose);
}

function writeHeaders(res: ServerResponse, headers: ResponseHeaders): void {
	for (const [name, value] of headers) {
		// Each cookie is its own header line, and iteration gives them one by
		// one under the same name.
		if (name !== "set-cookie") res.setHeader(name, value);
	}

	const cookies = headers.getSetCookie();
	if (cookies.length !== 0) res.setHeader("set-cookie", cookies);
}

// Sends a bare 500 in place of a response that could not be written.
function fail(
	res: ServerResponse,
	error: unknown,
	report: (error: unknown) => void,
): void {
	try {
		report(error);
	} catch {
		// Nothing sensible is left to do with an error from the reporter.
	}

	if (!res.headersSent) {
		for (const name of res.getHeaderNames()) res.removeHeader(name);
		// Said, since Node gives no length to a response whose length was
		// taken off, and sends it in chunks.
		res.setHeader("content-length", 0);
		res.statusCode = 500;
		res.statusMessage = "";
	}
	if (!res.writableEnded) res.end();
}
