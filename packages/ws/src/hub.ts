import {
	BartokResponse,
	fail,
	RESPONSE,
	TYPED_RESPONSE,
	UPGRADE,
	type Awaitable,
	type BartokRequest,
	type BaseContext,
	type BuiltinErrors,
	type HeadersInit,
	type SerializedResponse,
	type TypedResponse,
	type UpgradeBody,
} from "bartokjs";
import {
	sizeOf,
	type Connection,
	type Driver,
	type Listener,
	type Once,
	type WebSocketData,
} from "./connection.ts";
import { upgradeBun, upgradeUWebSockets } from "./driver-native.ts";
import { upgradeNode } from "./driver-node.ts";
import { upgradeCloudflare, upgradeDeno } from "./driver-web.ts";

/** Any response that a handler can return. */
export type AnyResponse = SerializedResponse | TypedResponse;

// What a request for a WebSocket is answered with, as the route's type has
// it: no status that the types know (the connection itself, a 426, a 501,
// what `upgrade` answered), or the error of a page of another origin. A
// typed response without its status here would be one of any status to
// `Undeclared`, which nothing can declare.
type Answer = SerializedResponse | BuiltinErrors["crossSiteRequest"];

/**
 * Callbacks and options of a `WebSocketHub`, shared by all of its
 * connections. The state of a single connection belongs on its peer.
 */
export interface WebSocketHandler<
	T = undefined,
	Ctx extends BaseContext = BaseContext,
> {
	/**
	 * Called for each upgrade request, before the connection is made. The
	 * return value becomes the peer's `data`, unless it is a response. A
	 * response is sent to the client in place of the connection, such as a
	 * 401 for a client that is not allowed to connect.
	 */
	upgrade?(ctx: Ctx): Awaitable<T | AnyResponse>;

	/**
	 * Called when the connection is made. The messages that it sends are the
	 * connection's first messages.
	 */
	open?(peer: WebSocketPeer<T>): void;

	/**
	 * Called for each message, with a string for a text message and bytes
	 * for a binary message. An error that it throws, or a rejection of the
	 * promise that it returns, is reported, and closes the connection
	 * (1011).
	 */
	message?(peer: WebSocketPeer<T>, data: WebSocketData): void | Promise<void>;

	/**
	 * Called when the connection ends, whichever side closed it. Receives
	 * the code and the reason that the client sent, or the ones that
	 * `peer.close()` was called with. The code is 1006 for a connection
	 * that broke.
	 */
	close?(peer: WebSocketPeer<T>, code: number, reason: string): void;

	/**
	 * Called for each open peer when the server starts to close
	 * (`request.closingSignal`), to send a last message. The peer is closed
	 * (1001) when the call is done, even if it throws. The error is
	 * reported.
	 */
	shutdown?(peer: WebSocketPeer<T>): void | Promise<void>;

	/** Headers for the handshake response. */
	headers?: HeadersInit;

	/**
	 * Other origins whose pages are allowed to connect: a single origin, a
	 * list of origins, or a function that returns whether an origin is
	 * allowed. Write an origin as browsers send it, such as
	 * `https://app.example.com`.
	 *
	 * By default, a page from another origin is rejected (403), including a
	 * page from a sibling subdomain. Browsers send the site's cookies with a
	 * handshake no matter which site's page started it, and only this check
	 * keeps another site's page from acting as the visitor. A request
	 * without an `Origin` header does not come from a browser, and is
	 * accepted.
	 */
	origins?:
		| string
		| readonly string[]
		| ((origin: string, ctx: Ctx) => Awaitable<boolean>);

	/**
	 * Subprotocols that the hub supports. The hub selects the first
	 * subprotocol that the client offers and that is in this list, as the
	 * peer's `protocol`. A client that offers none of them connects without
	 * a subprotocol.
	 */
	protocols?: readonly string[];

	/**
	 * Maximum size of an incoming message, in bytes. A client that sends a
	 * larger message is closed (1009). The default is 1,048,576 (1 MiB).
	 *
	 * On Node, a larger message is not read. Bun and uWebSockets.js have a
	 * limit of their own for the whole server, which a message has already
	 * passed when this limit is checked. So this option can only lower
	 * their limit. On Deno and Cloudflare Workers, only the platform's own
	 * limit keeps a message out of memory.
	 */
	maxMessageBytes?: number;

	/**
	 * Maximum number of bytes buffered for a client that does not read
	 * them. A client that would fall further behind is closed. So a hub
	 * buffers at most this many bytes for each client, or a single larger
	 * message, which is accepted when nothing is buffered before it. The
	 * default is 1,048,576 (1 MiB). A text is counted by its length.
	 *
	 * Bun and uWebSockets.js have a limit of their own, so this option can
	 * only lower their limit. By default, the limit of uWebSockets.js is
	 * 64 KiB (the behavior's `maxBackpressure`).
	 */
	maxBufferBytesPerClient?: number;

	/**
	 * Interval between the pings to each peer, in milliseconds. Pings keep
	 * a connection open through anything that closes idle connections. Does
	 * nothing on Deno and Cloudflare Workers, where a program cannot send a
	 * ping.
	 */
	pingInterval?: number;
}

/**
 * A single connection, with the `data` that `upgrade` returned and the
 * methods that send to it.
 */
export interface WebSocketPeer<T = undefined> {
	/** Whether the connection ended or is closing. */
	readonly closed: boolean;
	data: T;
	/** The selected subprotocol, or the empty string. */
	readonly protocol: string;

	/** Sends a string as a text message, and bytes as a binary message. */
	send(data: WebSocketData): void;
	/** Sends a ping. */
	ping(): void;
	/**
	 * Closes the connection with a code and a reason. By default, the code
	 * is 1000. Nothing is sent to the peer after this call. The hub's
	 * `close` is called when the client has answered.
	 */
	close(code?: number, reason?: string): void;
}

/** Options of `webSocket()`. */
export interface WebSocketInit extends Pick<
	WebSocketHandler,
	| "headers"
	| "origins"
	| "protocols"
	| "maxMessageBytes"
	| "maxBufferBytesPerClient"
	| "pingInterval"
> {
	/** Called when the connection is made. */
	onOpen?: (peer: WebSocketPeer) => void;
	/** See {@link WebSocketHandler.message}. */
	onMessage?: (
		peer: WebSocketPeer,
		data: WebSocketData,
	) => void | Promise<void>;
	/** Called when the connection ends, whichever side closed it. */
	onClose?: (peer: WebSocketPeer, code: number, reason: string) => void;
	/** See {@link WebSocketHandler.shutdown}. */
	onShutdown?: (peer: WebSocketPeer) => void | Promise<void>;
}

const DEFAULT_MAX_MESSAGE = 1024 * 1024;
const DEFAULT_MAX_BUFFER = 1024 * 1024;

const GOING_AWAY = 1001;
const ABNORMAL = 1006;
const INTERNAL_ERROR = 1011;

// What an answer to a handshake is made of by who makes the connection.
// A header of these names on the response is not sent a second time.
const OWN_HEADERS = new Set([
	"connection",
	"content-length",
	"content-type",
	"sec-websocket-accept",
	"sec-websocket-extensions",
	"sec-websocket-protocol",
	"transfer-encoding",
	"upgrade",
]);

// Who makes a connection of a request, by the adapter that the request
// came through: nobody for an adapter of a platform that has none.
function driverOf(request: BartokRequest): Driver | undefined {
	switch ((request.adapter as { name: string }).name) {
		case "node-http":
			return upgradeNode;
		case "bun":
			return upgradeBun;
		case "deno":
			return upgradeDeno;
		case "cloudflare":
			return upgradeCloudflare;
		case "uwebsockets":
			return upgradeUWebSockets;
		case "fetch":
			// The plain adapter, on a runtime whose way needs the request
			// alone. Which it is, is said by the adapter, as the conditions
			// of the core's package said it (`bartokjs/fetch`): nothing is
			// asked of the runtime here.
			switch ((request.adapter as { runtime?: string }).runtime) {
				case "deno":
					return upgradeDeno;
				case "workerd":
					return upgradeCloudflare;
			}
	}

	return undefined;
}

/** A peer, which also listens to its connection's events. */
class Peer<T> implements WebSocketPeer<T>, Listener {
	data: T;
	readonly protocol: string;

	#hub: WebSocketHub<T, any>;
	#request: BartokRequest;
	#maxBuffer: number;
	#connection: Connection | undefined;
	// Told to close, or closed.
	#closed = false;
	// The connection has said that it is over.
	#over = false;
	// What `close()` was told, which is what the connection then ended
	// with: a client answers with the code, and not always with the reason.
	#said: [code: number, reason: string] | undefined;

	/**
	 * Closing signal of the server that the peer is counted for.
	 *
	 * @internal
	 */
	"~server": AbortSignal | undefined;

	constructor(
		hub: WebSocketHub<T, any>,
		request: BartokRequest,
		data: T,
		protocol: string,
		maxBuffer: number,
	) {
		this.#hub = hub;
		this.#request = request;
		this.data = data;
		this.protocol = protocol;
		this.#maxBuffer = maxBuffer;
	}

	get closed(): boolean {
		return this.#closed;
	}

	send(data: WebSocketData): void {
		this["~push"](data, sizeOf(data));
	}

	/**
	 * Sends a message whose size was already measured.
	 *
	 * @internal
	 */
	"~push"(data: WebSocketData, size: number, once?: Once): void {
		const connection = this.#connection;
		if (this.#closed || !connection) return;

		try {
			const waiting = connection.buffered;
			if (waiting > 0 && waiting + size > this.#maxBuffer) {
				// Too far behind. A close that waits behind all of that would
				// not arrive either.
				this.#closed = true;
				connection.terminate();
				return;
			}

			connection.send(data, once);
		} catch (error) {
			this["~report"](error);
			this.#break();
		}
	}

	ping(): void {
		if (this.#closed) return;

		try {
			this.#connection?.ping();
		} catch (error) {
			this["~report"](error);
			this.#break();
		}
	}

	close(code = 1000, reason = ""): void {
		if (this.#closed) return;
		this.#closed = true;
		this.#said = [code, reason];

		try {
			this.#connection?.close(code, reason);
		} catch (error) {
			// A code or a reason that cannot be sent.
			this["~report"](error);
			this.#break();
		}
	}

	// Ends a connection that something went wrong with.
	#break(): void {
		this.#closed = true;
		try {
			this.#connection?.terminate();
		} catch {
			// It is gone, then.
		}
	}

	/** @internal */
	"~report"(error: unknown): void {
		this.#request.reportError(error);
	}

	"~opened"(connection: Connection): void {
		this.#connection = connection;
		this.#hub["~opened"](this, this.#request);
	}

	"~message"(data: WebSocketData): void {
		// What arrives after the peer was told to close is nobody's.
		if (!this.#closed) this.#hub["~message"](this, data);
	}

	"~closed"(code: number, reason: string): void {
		if (this.#over) return;
		this.#over = true;
		this.#closed = true;

		const said = this.#said;
		if (said) {
			this.#hub["~closed"](this, said[0], said[1]);
		} else {
			this.#hub["~closed"](this, code, reason);
		}
	}
}

// An empty body, for whoever reads the body of the response.
const NOTHING: AsyncIterator<Uint8Array> = {
	next: () => Promise.resolve({ done: true, value: undefined }),
	return: () => Promise.resolve({ done: true, value: undefined }),
};

/**
 * A hub of WebSockets for any number of clients:
 *
 * ```ts
 * const chat = new WebSocketHub({
 * 	open(peer) {
 * 		peer.send("welcome");
 * 	},
 * 	message(peer, data) {
 * 		chat.broadcast(data, (other) => other !== peer);
 * 	},
 * });
 *
 * app.get("/chat", chat.handler);
 * ```
 *
 * `T` is the type of a peer's `data`, which `upgrade` returns. `Ctx` is
 * the request context that `upgrade` requires. A route whose context has
 * at least that type can use the hub.
 *
 * The hub responds to a request that it accepts with a 101 response, which
 * goes through the chain's hooks like any other response. Its headers are
 * sent with the handshake response. The connection is made at the point
 * where the adapter would send that response.
 */
export class WebSocketHub<
	T = undefined,
	Ctx extends BaseContext = BaseContext,
> {
	readonly #handler: WebSocketHandler<T, Ctx>;
	readonly #peers = new Set<Peer<T>>();
	// The signals that say that a server closes, each with the listener
	// that is on it and the number of open peers that it is for.
	readonly #servers = new Map<
		AbortSignal,
		{ listener: () => void; peers: number }
	>();
	// Whether an origin is one of the others that may connect.
	readonly #trusted:
		| ((origin: string, ctx: Ctx) => Awaitable<boolean>)
		| undefined;
	#pinging: ReturnType<typeof setInterval> | undefined;

	constructor(handler: WebSocketHandler<T, Ctx> = {}) {
		this.#handler = handler;

		const origins = handler.origins;
		if (typeof origins === "function") {
			this.#trusted = origins;
		} else if (origins !== undefined) {
			const listed = new Set(typeof origins === "string" ? [origins] : origins);
			for (const origin of listed) {
				let written: string | undefined;
				try {
					written = new URL(origin).origin;
				} catch {
					// Not an address at all.
				}

				// Anything else would never be equal to what a browser sends,
				// and the mistake would show as clients that are refused.
				if (written !== origin) {
					throw new TypeError(
						`"${origin}" is not a valid origin. Write an origin as browsers send it, such as "https://app.example.com". For other rules, pass a function`,
					);
				}
			}

			this.#trusted = (origin) => listed.has(origin);
		}
	}

	/** The hub as a route handler: `app.get("/chat", s.handler)`. */
	readonly handler = (ctx: Ctx): Awaitable<Answer> => this.respond(ctx);

	/**
	 * The open peers. To send to all of them, use `broadcast()`, which is not
	 * affected by a peer that closes during the loop.
	 */
	get peers(): ReadonlySet<WebSocketPeer<T>> {
		return this.#peers;
	}

	/**
	 * Sends a message to every open peer, or to the peers for which
	 * `filter` returns `true`.
	 */
	broadcast(
		data: WebSocketData,
		filter?: (peer: WebSocketPeer<T>) => boolean,
	): void {
		if (this.#peers.size === 0) return;

		const size = sizeOf(data);
		const once: Once | undefined = typeof data === "string" ? {} : undefined;
		// A copy: a peer that is closed by this leaves the set.
		for (const peer of [...this.#peers]) {
			if (!filter || filter(peer)) peer["~push"](data, size, once);
		}
	}

	/**
	 * Returns the response for a request: the response that creates the
	 * connection, or another response in its place. The other responses are
	 * a 426 for a request that is not an upgrade request, a 501 on a
	 * platform without WebSockets, a 403 (the `crossSiteRequest` error, as
	 * in `csrf()`) for a page from another origin, and the response that
	 * `upgrade` returned.
	 */
	respond(ctx: Ctx): Awaitable<Answer> {
		const request = ctx.request;
		const headers = request.headers;

		if (
			request.method !== "GET" ||
			headers.get("upgrade")?.toLowerCase() !== "websocket" ||
			!headers.get("sec-websocket-key")
		) {
			return new BartokResponse(null, {
				status: 426,
				headers: { upgrade: "websocket" },
			});
		}

		const driver = driverOf(request);
		if (!driver) return new BartokResponse(null, { status: 501 });

		// An empty one is as good as none, which is what is not a browser.
		const origin = headers.get("origin") || null;
		if (origin !== null) {
			// What a browser sends is in lower case and without the port that
			// its scheme has anyway, and so is the origin of a URL.
			const own = request.toURL()?.origin ?? null;
			if (origin !== own) {
				const refuse = () =>
					fail(ctx as BaseContext, "crossSiteRequest", 403, {
						site: null,
						origin,
						own,
					});

				const trusted = this.#trusted;
				if (!trusted || origin === "null") return refuse();

				const may = trusted(origin, ctx);
				// Whatever has a `then` is waited for, as in the run.
				if (typeof (may as { then?: unknown }).then === "function") {
					return Promise.resolve(may).then((may) =>
						may ? this.#upgrade(ctx, driver) : refuse(),
					);
				}
				if (!may) return refuse();
			}
		}

		return this.#upgrade(ctx, driver);
	}

	#upgrade(ctx: Ctx, driver: Driver): Awaitable<SerializedResponse> {
		const upgrade = this.#handler.upgrade;
		if (!upgrade) return this.#accept(ctx.request, undefined as T, driver);

		const result = upgrade(ctx);
		return typeof (result as { then?: unknown } | null | undefined)?.then ===
			"function"
			? Promise.resolve(result).then((data) =>
					isResponse(data)
						? data
						: this.#accept(ctx.request, data as T, driver),
				)
			: isResponse(result)
				? result
				: this.#accept(ctx.request, result as T, driver);
	}

	#accept(request: BartokRequest, data: T, driver: Driver): BartokResponse {
		const handler = this.#handler;

		// The first that the client would like, of those that are spoken.
		let protocol: string | undefined;
		const spoken = handler.protocols;
		const offered = spoken && request.headers.get("sec-websocket-protocol");
		if (offered) {
			for (const part of offered.split(",")) {
				const name = part.trim();
				if (spoken.includes(name)) {
					protocol = name;
					break;
				}
			}
		}

		const peer = new Peer<T>(
			this,
			request,
			data,
			protocol ?? "",
			handler.maxBufferBytesPerClient ?? DEFAULT_MAX_BUFFER,
		);
		const maxMessageBytes = handler.maxMessageBytes ?? DEFAULT_MAX_MESSAGE;

		const body: UpgradeBody = {
			// Called by the adapter where it would send the response: so what
			// the hooks did to the headers is in them.
			[UPGRADE]: (request, response) => {
				const sent: [string, string][] = [];
				const headers =
					response instanceof BartokResponse
						? response.peekHeaders()
						: response.headers;
				if (headers) {
					for (const [name, value] of headers) {
						if (!OWN_HEADERS.has(name.toLowerCase())) sent.push([name, value]);
					}
				}

				return driver({
					request,
					headers: sent,
					protocol,
					maxMessageBytes,
					listener: peer,
				});
			},
			[Symbol.asyncIterator]: () => NOTHING,
		};

		return new BartokResponse(body, { status: 101, headers: handler.headers });
	}

	/**
	 * Called when a peer's connection is made.
	 *
	 * @internal
	 */
	"~opened"(peer: Peer<T>, request: BartokRequest): void {
		this.#peers.add(peer);

		const signal = request.closingSignal;
		// A signal that is aborted does not tell again: see below.
		if (signal && !signal.aborted) {
			let server = this.#servers.get(signal);
			if (!server) {
				// One listener for all the peers of a server, and none while
				// there is no peer: a signal lives as long as its server.
				const listener = () => this.#shutdown(signal);
				signal.addEventListener("abort", listener);
				server = { listener, peers: 0 };
				this.#servers.set(signal, server);
			}
			server.peers++;
			peer["~server"] = signal;
		}

		// One timer for all the peers, and none while there is no peer.
		const interval = this.#handler.pingInterval;
		if (interval && !this.#pinging) {
			this.#pinging = setInterval(() => {
				for (const peer of [...this.#peers]) peer.ping();
			}, interval);
			// It keeps no process alive that has nothing else to do.
			(this.#pinging as { unref?: () => void }).unref?.();
		}

		try {
			this.#handler.open?.(peer);
		} catch (error) {
			request.reportError(error);
			peer.close(INTERNAL_ERROR);
		}

		// The server began to close before the connection was made, while
		// `upgrade` was waited for or the response was on its way. Nothing
		// will tell this peer, so it gets its last word now.
		if (signal?.aborted && !peer.closed) this.#last(peer);
	}

	/**
	 * Called when a message arrives for a peer.
	 *
	 * @internal
	 */
	"~message"(peer: Peer<T>, data: WebSocketData): void {
		const message = this.#handler.message;
		if (!message) return;

		const failed = (error: unknown) => {
			peer["~report"](error);
			peer.close(INTERNAL_ERROR);
		};

		try {
			const result = message(peer, data);
			if (result instanceof Promise) result.catch(failed);
		} catch (error) {
			failed(error);
		}
	}

	/**
	 * Called when a peer's connection ends.
	 *
	 * @internal
	 */
	"~closed"(peer: Peer<T>, code: number, reason: string): void {
		// One that never opened was never here.
		if (!this.#peers.delete(peer)) return;

		const signal = peer["~server"];
		const server = signal && this.#servers.get(signal);
		if (server && --server.peers === 0) {
			signal.removeEventListener("abort", server.listener);
			this.#servers.delete(signal);
		}

		if (this.#peers.size === 0 && this.#pinging) {
			clearInterval(this.#pinging);
			this.#pinging = undefined;
		}

		try {
			// A connection that broke has no code: the platforms say 1006
			// for it, or nothing.
			this.#handler.close?.(peer, code || ABNORMAL, reason);
		} catch (error) {
			peer["~report"](error);
		}
	}

	// A server starts to close: each of its peers gets its last word.
	#shutdown(signal: AbortSignal): void {
		for (const peer of [...this.#peers]) {
			if (peer["~server"] === signal) this.#last(peer);
		}
	}

	// The last word of a peer whose server closes, and its end.
	#last(peer: Peer<T>): void {
		const shutdown = this.#handler.shutdown;
		if (!shutdown) {
			peer.close(GOING_AWAY);
			return;
		}

		// In an async function, so that what it throws is a rejection too.
		void (async () => shutdown(peer))()
			.catch((error: unknown) => {
				peer["~report"](error);
			})
			.finally(() => {
				peer.close(GOING_AWAY);
			});
	}
}

// A typed response is one that can be sent, whatever its type says.
function isResponse(value: unknown): value is SerializedResponse {
	return (
		value instanceof Response ||
		(typeof value === "object" &&
			value !== null &&
			((value as { [RESPONSE]?: true })[RESPONSE] === true ||
				(value as { [TYPED_RESPONSE]?: true })[TYPED_RESPONSE] === true))
	);
}

/**
 * Returns a response that upgrades a single request to a WebSocket:
 *
 * ```ts
 * app.get("/echo", ({ request }) =>
 * 	webSocket(request, {
 * 		onMessage(peer, data) {
 * 			peer.send(data);
 * 		},
 * 	}),
 * );
 * ```
 *
 * The callbacks are closures, so they can use what the handler knows about
 * the request, such as the user that a hook found or a path parameter. To
 * reject a client, a handler returns another response in place of this
 * one.
 *
 * For messages that go to many clients, see {@link WebSocketHub}.
 */
export function webSocket(
	request: BartokRequest,
	options: WebSocketInit = {},
): Awaitable<Answer> {
	const hub = new WebSocketHub({
		open: options.onOpen,
		message: options.onMessage,
		close: options.onClose,
		shutdown: options.onShutdown,
		headers: options.headers,
		origins: options.origins,
		protocols: options.protocols,
		maxMessageBytes: options.maxMessageBytes,
		maxBufferBytesPerClient: options.maxBufferBytesPerClient,
		pingInterval: options.pingInterval,
	});

	return hub.respond({ request });
}
