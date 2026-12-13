import { collectWithNodeStream } from "../adapter-fetch/collect-node-stream.ts";
import {
	FetchRequest,
	targetOfCheckedUrl,
} from "../adapter-fetch/fetch-request.ts";
import { fail, toWebResponse } from "../adapter-fetch/fetch-response.ts";
import { printError, type Awaitable, type Handler } from "../composer.ts";
import {
	behindProxy,
	createForwarding,
	type ForwardingOptions,
} from "../forwarding.ts";
import {
	clientAddress,
	type BaseContext,
	type RequestOwner,
} from "../request.ts";
import type { SerializedResponse } from "../response.ts";

/**
 * What the adapter uses of the server that `Bun.serve` returns.
 *
 * It is not Bun's own type on purpose: that type differs from one version
 * of Bun's types to the next, and a program that only names this adapter
 * should not need them. A program that runs on Bun can have Bun's type in
 * its place, with one line:
 *
 * ```ts
 * declare module "@bartokjs/bartok/bun" {
 * 	interface BunServer extends Bun.Server<unknown> {}
 * }
 * ```
 */
export interface BunServer {
	requestIP(request: Request): { address: string } | null;
	readonly protocol: "http" | "https" | null;
}

/**
 * What `Bun.serve` takes as its `websocket`, for a server whose app has
 * WebSockets:
 *
 * ```ts
 * Bun.serve({
 * 	fetch: createBunHandler(app.createHandler()),
 * 	websocket: bunWebSocket,
 * });
 * ```
 *
 * Bun has one set of these functions for a whole server, and upgrades no
 * request on a server without one. This one hands each event to the
 * function of the same name in the `data` that the connection was upgraded
 * with (`server.upgrade(request, { data })`), which is how a body that is
 * marked with `UPGRADE` gets them. `serve()` gives this itself.
 *
 * Bun's limits are for the whole server too, and go beside the functions:
 * `{ ...bunWebSocket, maxPayloadLength: 64 * 1024 }`.
 */
export const bunWebSocket: BunWebSocketEvents<BunWebSocket> = {
	open(ws) {
		ws.data.open?.(ws);
	},
	message(ws, message) {
		ws.data.message?.(ws, message);
	},
	close(ws, code, reason) {
		ws.data.close?.(ws, code, reason);
	},
	drain(ws) {
		ws.data.drain?.(ws);
	},
};

/** The events of a WebSocket on Bun, as `Bun.serve` and `bunWebSocket` have them. */
export interface BunWebSocketEvents<Socket> {
	open?(ws: Socket): void;
	message?(ws: Socket, message: string | Uint8Array): void;
	close?(ws: Socket, code: number, reason: string): void;
	drain?(ws: Socket): void;
}

/**
 * What `bunWebSocket` uses of a WebSocket of Bun's: its `data`, which has
 * the functions for its events. They are given the socket as Bun made it.
 */
export interface BunWebSocket {
	readonly data: BunWebSocketEvents<any>;
}

/** What a request of the Bun adapter has as its `adapter`. */
export interface BunAdapter {
	readonly name: "bun";
	/** The server that `Bun.serve` returned. */
	readonly server: BunServer;
	/**
	 * Bun's own request, for what needs it, such as `server.upgrade()`.
	 * Reading its body takes the body away from Bartok.
	 */
	readonly request: Request;
}

// By the package's name: see the note in the Node adapter.
declare module "@bartokjs/bartok" {
	interface Adapters {
		bun: BunAdapter;
	}
}

export interface BunHandlerOptions extends ForwardingOptions {
	/**
	 * What `Bun.serve` is given as `maxRequestBodySize`: the largest body
	 * that the server lets through. The default is Bun's own, 128 MiB.
	 *
	 * A body parser that takes at least this much, or that has no limit of
	 * its own (`maxSize: 0`), leaves the limit to Bun: it reads with Bun's own
	 * reader at once, without looking at the request first, and Bun refuses
	 * a body that is too large by itself. A parser with a smaller limit
	 * looks at the length that a body says, and has to count a body that says
	 * none while it reads. So a server whose limit is that of its parsers
	 * reads every body the fastest way:
	 *
	 * ```ts
	 * const maxRequestBodySize = 1024 * 1024;
	 * Bun.serve({
	 * 	maxRequestBodySize,
	 * 	fetch: createBunHandler(handler, { maxRequestBodySize }),
	 * });
	 * ```
	 *
	 * It has to be what the server has: with a number that is lower than
	 * the server's, a parser that takes that much reads a body up to the
	 * server's.
	 */
	maxRequestBodySize?: number;
	/**
	 * Receives an error that left no response to send, such as a header that
	 * the platform refused or a body that failed while it was sent, and the
	 * errors that are reported for a request, with the context of the
	 * request.
	 *
	 * Not the error of a web stream that a handler made its body: Bun reads
	 * that itself, prints the error and tells nobody.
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

/**
 * Turns a handler into the `fetch` function of `Bun.serve`:
 *
 * ```ts
 * Bun.serve({ fetch: createBunHandler(app.createHandler()) });
 * ```
 *
 * The promises of `waitUntil` go to the option of that name, and to nobody
 * without it. `serve()` starts the server as well, and keeps track of them.
 *
 * Bun opens a file when it sends it. For one that it cannot open it asks
 * the `error` function of `Bun.serve`, and without one it answers with a
 * page of its own, which says where the file is unless Bun is told that it
 * runs in production. `serve()` gives that function. A program that calls
 * `Bun.serve` itself is better off with one:
 *
 * ```ts
 * Bun.serve({
 * 	fetch: createBunHandler(handler),
 * 	error(error) {
 * 		console.error(error);
 * 		return new Response(null, { status: 500 });
 * 	},
 * });
 * ```
 */
export function createBunHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: BunHandlerOptions = {},
): (request: Request, server: BunServer) => Response | Promise<Response> {
	// An error goes to one place. What goes wrong in a run: to the handler's
	// own `onUnhandledError`, and to the one here when the handler has
	// none. What goes wrong here, while a response is made and sent, and
	// what a request reports: the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const maxRequestBodySize =
		options.maxRequestBodySize ?? DEFAULT_MAX_REQUEST_BODY_SIZE;

	const owner: RequestOwner = {
		waitUntil: options.waitUntil ?? (() => {}),
		reportError: (error, request) => report(error, { request }),
		closingSignal: options.closingSignal,
	};

	// Behind a proxy the requests are of a class that says what the proxy
	// says. Which it is is settled here, once.
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(BunRequest, forwarding)
		: BunRequest;

	// Filling a prepared context is the fastest way in.
	handler.prepare(["request"]);

	return (webRequest, server) => {
		const target = targetOfCheckedUrl(webRequest.url);
		if (!target) return new Response(null, { status: 400 });

		const method = webRequest.method;

		const ctx = handler.createContext();

		// The composer turns every error into a response. What can still throw
		// is making a `Response` of one: the platform checks the status and
		// the headers there.
		try {
			ctx.request = new RequestClass(
				webRequest,
				server,
				owner,
				target.scheme,
				target.path,
				target.queryString,
				maxRequestBodySize,
			);
			const result = handler.run(ctx, own);

			return result instanceof Promise
				? result
						.then(
							(response) => toWebResponse(response, method, report, ctx),
							(error: unknown) => fail(error, report, ctx),
						)
						.catch((error: unknown) => fail(error, report, ctx))
				: toWebResponse(result, method, report, ctx);
		} catch (error) {
			return fail(error, report, ctx);
		}
	};
}

export class BunRequest extends FetchRequest {
	#server: BunServer;
	#scheme: "http" | "https" | undefined;
	#adapter: BunAdapter | undefined;

	constructor(
		request: Request,
		server: BunServer,
		owner: RequestOwner,
		scheme: "http" | "https" | undefined,
		path: string,
		queryString: string,
		maxRequestBodySize: number = DEFAULT_MAX_REQUEST_BODY_SIZE,
	) {
		super(request, owner, path, queryString, maxRequestBodySize);
		this.#server = server;
		this.#scheme = scheme;
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): BunAdapter {
		return (this.#adapter ??= {
			name: "bun",
			server: this.#server,
			request: this.request,
		});
	}

	// Bun takes the scheme of the URL from how the server listens, whatever
	// the request line says. A request without a usable `Host` header has a
	// URL without one, and then the server is asked.
	get scheme(): "http" | "https" {
		return this.#scheme ?? this.#server.protocol ?? "http";
	}

	get remoteAddress(): string | null {
		const address = this.#server.requestIP(this.request)?.address;
		return address ? clientAddress(address) : null;
	}

	// Bun has `node:stream`, whose `Readable.fromWeb` reads from the native
	// source of a request's body: a small body in chunks costs 19 µs this
	// way and 49 µs with a web reader. The buffers it reads into are 256 KiB
	// unless told, and cleared; with 4 KiB a small body is a fifth cheaper
	// and a large one costs the same.
	protected override collect(
		body: ReadableStream<Uint8Array>,
		maxSize: number,
	): Promise<Uint8Array> {
		return collectWithNodeStream(body, maxSize, 4096);
	}

	override bytes(maxSize: number): Awaitable<Uint8Array> {
		const result = super.bytes(maxSize);
		return result instanceof Promise
			? result.then(undefined, overServerLimit)
			: result;
	}

	override text(maxSize: number): Awaitable<string> {
		const result = super.text(maxSize);
		return typeof result === "string"
			? result
			: result.then(undefined, overServerLimit);
	}
}

// Bun's own default for `maxRequestBodySize`.
const DEFAULT_MAX_REQUEST_BODY_SIZE = 128 * 1024 * 1024;

// A body in chunks that goes over the server's own limit makes its read
// fail with a plain error, which is known by its message alone. A reader
// says "too large" with a `RangeError`, whoever found it out. (Bun has
// answered such a request with a 413 itself by then, and what the handler
// answers is not sent.)
function overServerLimit(error: unknown): never {
	if (
		error instanceof Error &&
		error.message === "Request body exceeded maxRequestBodySize"
	) {
		throw new RangeError("Max size exceeded", { cause: error });
	}

	throw error;
}
