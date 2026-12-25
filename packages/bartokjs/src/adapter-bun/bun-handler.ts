import {
	FetchRequest,
	targetOfCheckedUrl,
} from "../adapter-fetch/fetch-request.ts";
import { fail, toWebResponse } from "../adapter-fetch/fetch-response.ts";
import { printError, type Awaitable, type Handler } from "../composer.ts";
import {
	behindProxy,
	createForwarding,
	type ListenerForwardingOptions,
} from "../forwarding.ts";
import {
	clientAddress,
	RequestAbortedError,
	type BaseContext,
	type RequestOwner,
} from "../request.ts";
import type { SerializedResponse } from "../response.ts";
import { BUN_WAYS } from "./ways.ts";

/**
 * Members of the server that `Bun.serve` returns, as far as the adapter
 * uses them.
 *
 * This is deliberately not Bun's own type. Bun's type differs from one
 * version of Bun's types to the next, and a program that only imports this
 * adapter should not require them. A program that runs on Bun can replace
 * this type with Bun's:
 *
 * ```ts
 * declare module "bartokjs/bun" {
 * 	interface BunServer extends Bun.Server<unknown> {}
 * }
 * ```
 */
export interface BunServer {
	requestIP(request: Request): { address: string } | null;
	readonly protocol: "http" | "https" | null;
}

/**
 * WebSocket handlers for the `websocket` option of `Bun.serve`, for a
 * server whose app uses WebSockets:
 *
 * ```ts
 * Bun.serve({
 * 	fetch: createBunHandler(app.createHandler()),
 * 	websocket: bunWebSocket,
 * });
 * ```
 *
 * Bun has one set of these handlers for the whole server, and does not
 * upgrade a request on a server without them. `bunWebSocket` passes each
 * event to the function of the same name in the `data` that the connection
 * was upgraded with (`server.upgrade(request, { data })`). A body that is
 * marked with `UPGRADE` receives the events that way. `serve()` sets this
 * option itself.
 *
 * Bun's WebSocket limits also apply to the whole server, and go next to
 * the handlers: `{ ...bunWebSocket, maxPayloadLength: 64 * 1024 }`.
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

/**
 * Handlers of a WebSocket's events on Bun, as `Bun.serve` and
 * `bunWebSocket` have them.
 */
export interface BunWebSocketEvents<Socket> {
	open?(ws: Socket): void;
	message?(ws: Socket, message: string | Uint8Array): void;
	close?(ws: Socket, code: number, reason: string): void;
	drain?(ws: Socket): void;
}

/**
 * Member of Bun's WebSocket that `bunWebSocket` uses: its `data`, which has
 * the handlers of its events. They receive Bun's own socket.
 */
export interface BunWebSocket {
	readonly data: BunWebSocketEvents<any>;
}

/** The `adapter` of a request of the Bun adapter. */
export interface BunAdapter {
	readonly name: "bun";
	/** Server that `Bun.serve` returned. */
	readonly server: BunServer;
	/**
	 * Bun's own request, for APIs that require it, such as
	 * `server.upgrade()`. Reading its body takes the body away from Bartok.
	 */
	readonly request: Request;
}

// By the package's name: see the note in the Node adapter.
declare module "bartokjs" {
	interface Adapters {
		bun: BunAdapter;
	}
}

export interface BunHandlerOptions extends ListenerForwardingOptions {
	/**
	 * The `maxRequestBodySize` that `Bun.serve` was given: the largest body,
	 * in bytes, that the server accepts. Defaults to Bun's own default,
	 * 128 MiB.
	 *
	 * A body parser whose limit is at least this size, or that has no limit
	 * (`maxSize: 0`), leaves the limit to Bun. It reads the body with Bun's
	 * own reader at once, without checking the request first, and Bun
	 * rejects a body that is too large. A parser with a smaller limit checks
	 * the body's `Content-Length`, and counts the bytes of a body without
	 * one while it reads. A server with the same limit as its parsers reads
	 * every body the fastest way:
	 *
	 * ```ts
	 * const maxRequestBodySize = 1024 * 1024;
	 * Bun.serve({
	 * 	maxRequestBodySize,
	 * 	fetch: createBunHandler(handler, { maxRequestBodySize }),
	 * });
	 * ```
	 *
	 * Must be the server's value. With a lower value than the server's, a
	 * parser whose limit is at least that value reads a body up to the
	 * server's limit.
	 */
	maxRequestBodySize?: number;
	/**
	 * Receives the errors that happen while a response is being sent, such
	 * as a header that the platform rejected or a body that failed, and the
	 * errors that a request reports, with the request context.
	 *
	 * Does not receive the error of a web stream that a handler returned as
	 * the body. Bun reads such a stream itself, prints its error, and
	 * notifies nobody.
	 *
	 * Without this option, those errors go to the handler's
	 * `onUnhandledError`, and are printed with `console.error` if the handler
	 * has none. If the handler has no `onUnhandledError`, this function also
	 * receives the errors that happen while the handler runs. Setting one of
	 * the two is enough to receive every error.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
	/**
	 * Receives each promise that is passed to a request's `waitUntil()`, so
	 * that the program that runs the server can wait for them before it
	 * exits. The promises never reject. Without this option, nothing keeps
	 * track of them. `serve()` sets this option itself.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * Signal that requests have as their `closingSignal`, aborted when the
	 * server starts to close. `serve()` sets this option itself.
	 */
	closingSignal?: AbortSignal;
}

/**
 * Creates the `fetch` function of `Bun.serve` from a handler:
 *
 * ```ts
 * Bun.serve({ fetch: createBunHandler(app.createHandler()) });
 * ```
 *
 * The promises that are passed to `waitUntil()` go to the `waitUntil`
 * option, and nowhere without it. `serve()` also starts the server, and
 * keeps track of those promises.
 *
 * Bun opens a file when it sends it. If it cannot open the file, it calls
 * the `error` function of `Bun.serve`. Without that function, Bun responds
 * with an error page of its own, which shows the file's path unless Bun
 * runs in production mode. `serve()` provides that function. A program
 * that calls `Bun.serve` itself should provide one too:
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
		handler,
		closingSignal: options.closingSignal,
		own: BUN_WAYS,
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
							(response) =>
								toWebResponse(response, method, report, ctx, BUN_WAYS),
							(error: unknown) => fail(error, report, ctx),
						)
						.catch((error: unknown) => fail(error, report, ctx))
				: toWebResponse(result, method, report, ctx, BUN_WAYS);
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
	// The read's own error is the cause of what a failed read throws.
	const cause = error instanceof RequestAbortedError ? error.cause : error;
	if (
		cause instanceof Error &&
		cause.message === "Request body exceeded maxRequestBodySize"
	) {
		throw new RangeError("Max size exceeded", { cause });
	}

	throw error;
}
