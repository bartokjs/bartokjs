import { Buffer } from "node:buffer";
import {
	createServer,
	type Server as HttpServer,
	type IncomingMessage,
	type ServerOptions as ServerOptionsOfNode,
} from "node:http";
import type {
	Http2SecureServer,
	Http2Server,
	ServerHttp2Session,
} from "node:http2";
import type {
	Server as HttpsServer,
	ServerOptions as ServerOptionsOfHttps,
} from "node:https";
import { createRequire } from "node:module";
import type { ListenOptions, Socket } from "node:net";
import type { Duplex } from "node:stream";
import {
	createNodeListener,
	createNodeUpgradeListener,
	type NodeListenerOptions,
} from "../adapter-node/node-listener.ts";
import {
	AbstractServer,
	forwardingOf,
	IN_SECOND,
	portOf,
	refuseOwned,
	unixOf,
} from "./abstract-server.ts";
import type {
	Servable,
	Server,
	ServerOptions,
	TlsOptions,
} from "./serve-interface.ts";

/**
 * Options of `serve()` that only Node supports, in the third argument of
 * the `serve()` of `bartokjs/node`.
 *
 * Besides Bartok's three own options, these are Node's options: those of
 * `createServer()` from `node:http` (`keepAliveTimeout`, `requestTimeout`,
 * `maxHeaderSize`, …), with `tls` or `http2` those of `node:https` and
 * `node:tls` (`minVersion`, `ciphers`, `SNICallback`, …), and `backlog`
 * and `exclusive` of `listen()`.
 *
 * The options that `serve()` sets itself are not among them, and `serve()`
 * throws if one is given: the address to listen on, and which requests are
 * upgrade requests. The TLS keys (`key`, `cert`, `ca`, `passphrase`,
 * `pfx`) can be given here, in the forms that only Node accepts, instead
 * of in `tls`. Each of them must be given in only one of the two places.
 */
export interface NodeServerOptions
	extends
		Omit<ServerOptionsOfHttps, "shouldUpgradeCallback">,
		Pick<ListenOptions, "backlog" | "exclusive"> {
	/**
	 * Also closes the connections on which the client never sent anything,
	 * when the server closes. Browsers open such connections in advance,
	 * and `node:http` waits for them when it closes, as long as the time of
	 * `gracefulShutdown` allows. With `tls`, the handshake does not count. A
	 * connection that completed the handshake and sent nothing else is
	 * closed too.
	 *
	 * Disabled by default, because it adds a listener to each connection,
	 * which cost 1 to 3 percent under load when it was measured. Worth it
	 * for a server that browsers connect to directly.
	 *
	 * Only needed before Node 26.4. From Node 26.4, Node closes these
	 * connections itself when the server closes (nodejs/node#63470), and the
	 * option does nothing. Node 22 and 24 do not have the change.
	 *
	 * When this server runs on Bun, the option requires Bun 1.5. Before Bun
	 * 1.5, a connection reported that it had read nothing while its request
	 * was in progress (oven-sh/bun#28709), and the option closed it.
	 */
	dropPreRequestSockets?: boolean;
	/** The adapter's option of the same name. See `createNodeListener`. */
	lazyAbort?: boolean;
	/**
	 * Node middleware around the app, as in Connect and Express: a list that
	 * runs before the app, or `{ before, after }`. The adapter's option of
	 * the same name. See `createNodeListener`.
	 */
	middleware?: NodeListenerOptions["middleware"];
}

type NativeServer = HttpServer | HttpsServer | Http2Server | Http2SecureServer;

/**
 * Starts a server on `node:http` for an app or a handler, or on
 * `node:https` or `node:http2` when the options request it.
 *
 * The third argument has the options that only Node supports. See
 * `NodeServerOptions`. Node's own server is `server.node`.
 */
export function serve(
	app: Servable,
	options: ServerOptions = {},
	platform: NodeServerOptions = {},
): Server & { readonly node: NativeServer } {
	return new NodeServer(app, options, platform);
}

// What `serve()` says itself, and so refuses among the options of Node.
const OWNED = {
	port: IN_SECOND,
	hostname: IN_SECOND,
	host: "serve() takes it as hostname, in the second argument",
	reusePort: IN_SECOND,
	ipv6Only: IN_SECOND,
	tls: IN_SECOND,
	http2: IN_SECOND,
	path: "serve() takes it as unix, in the second argument",
	signal: "serve() closes the server itself, with server.close()",
	shouldUpgradeCallback: "serve() decides which requests are upgrades",
};

const KEYS = ["key", "cert", "ca", "passphrase"] as const;

class NodeServer extends AbstractServer {
	override readonly runtime = "node" as const;

	readonly node: NativeServer;
	// Every open connection, only with `dropPreRequestSockets` or `http2`.
	#sockets = new Set<Socket>();
	// With `tls` and `dropPreRequestSockets`, what each connection is once
	// its handshake is done: a socket of its own, which counts what was read
	// of what the client said and not the handshake.
	#secured = new Set<Socket>();
	// Whether `dropPreRequestSockets` is on.
	#drop: boolean;
	// Every open HTTP/2 session.
	#sessions = new Set<ServerHttp2Session>();
	// Every open connection that a request for an upgrade came on: Node's
	// server no longer counts those among the ones that it can close.
	#upgraded = new Set<Duplex>();

	constructor(
		app: Servable,
		options: ServerOptions,
		platform: NodeServerOptions,
	) {
		refuseOwned(platform, "Node", OWNED);
		const unix = unixOf(options);
		const tls = options.tls;
		if (tls) {
			for (const key of KEYS) {
				if (tls[key] !== undefined && platform[key] !== undefined) {
					throw new TypeError(
						`serve(): ${key} is given twice, in tls and in Node's options: give it in only one of them`,
					);
				}
			}
		}
		// A server whose keys are among the options of Node alone is one of
		// `node:https` as well.
		const secure =
			!!tls ||
			platform.key !== undefined ||
			platform.cert !== undefined ||
			platform.pfx !== undefined;
		super(app, options, secure);
		const {
			dropPreRequestSockets,
			lazyAbort,
			middleware,
			backlog,
			exclusive,
			...native
		} = platform;
		this.#drop = dropPreRequestSockets === true;

		const listenerOptions: NodeListenerOptions = {
			...forwardingOf(this.options),
			unixSocket: unix !== undefined,
			lazyAbort,
			middleware,
			onUnhandledError: this.options.onUnhandledError,
			waitUntil: this.waitUntil,
			closingSignal: this.closingSignal,
		};
		const listener = createNodeListener(this.handler, listenerOptions);

		this.node = createNative(this.options, secure, native, listener);
		// A request for a WebSocket. An app without one answers it as it
		// answers any other request, and nothing is paid for a request that
		// asks for none. HTTP/2 has nothing of this form, so a server that
		// speaks it alone gets none: one with `tls` speaks HTTP/1.1 as well,
		// which is how a browser asks.
		if (!this.options.http2 || secure) {
			const onUpgrade = createNodeUpgradeListener(
				this.handler,
				listenerOptions,
			);
			this.node.on(
				"upgrade",
				(req: IncomingMessage, socket: Duplex, head: Buffer) => {
					this.#upgraded.add(socket);
					socket.once("close", () => this.#upgraded.delete(socket));
					onUpgrade(req, socket, head);
				},
			);
		}
		const listen = () =>
			this.node.listen(
				unix === undefined
					? {
							host: this.options.hostname,
							port: portOf(this.options.port),
							ipv6Only: this.options.ipv6Only,
							reusePort: this.options.reusePort,
							backlog,
							exclusive,
						}
					: { path: unix, backlog, exclusive },
			);
		this.#wireEvents(listen);
		// Before the server listens: a signal that comes between the two
		// would end the process as a signal does.
		this.installGracefulShutdown();
		listen();
	}

	protected override closeNative(force: boolean): void {
		this.node.close();
		// An HTTP/2 server that closes leaves its sessions open on Node 22
		// (26 closes them itself). Closing one lets its requests finish.
		for (const session of this.#sessions) session.close();
		if (force) {
			this.forceCloseConnections();
			return;
		}

		// `close()` closes the connections that are between two requests
		// when it is called, and waits for the others: a connection that is
		// kept alive stays open after its request is answered, for as long as
		// the server keeps one. So they are closed again every 100 ms.
		//
		// Before Node 26.4 it also waits for a connection on which no request
		// was sent yet, which `closeIdleConnections()` did not count as idle
		// (nodejs/node#63452). One that has read nothing can be closed safely,
		// if the option says so.
		const drop = this.#drop;
		if (drop) this.#dropPreRequestSockets();
		const sweep = setInterval(() => {
			if (drop) this.#dropPreRequestSockets();
			closeIdleConnections(this.node);
		}, 100);
		void this.closed.finally(() => clearInterval(sweep));
	}

	#dropPreRequestSockets(): void {
		for (const socket of this.#sockets) {
			if (socket.bytesRead === 0) socket.destroy();
		}

		// With `tls` the handshake is read on the connection, so the one
		// above has read something when a client has only shaken hands, which
		// is what a browser does ahead of time. The socket that the handshake
		// gave has read nothing then.
		for (const socket of this.#secured) {
			if (socket.bytesRead === 0) socket.destroy();
		}
	}

	protected override forceCloseConnections(): void {
		if (this.options.http2) {
			// An HTTP/2 server has nothing that closes its connections.
			for (const socket of this.#sockets) socket.destroy();
		} else {
			(this.node as HttpServer).closeAllConnections();
			for (const socket of this.#upgraded) socket.destroy();
		}
	}

	#wireEvents(listen: () => void) {
		this.node.on("listening", () => {
			// The path, for a server on a Unix domain socket.
			const addr = this.node.address() as
				{ address: string; port: number } | string;
			this.onNativeListening(
				typeof addr === "string"
					? { hostname: "", port: 0, unix: addr }
					: { hostname: addr.address, port: addr.port },
			);
		});

		this.node.on("error", (error: Error) => {
			this.onNativeListenError(error, listen);
		});

		this.node.on("close", () => {
			this.onNativeClose();
		});

		if (this.options.http2) {
			this.node.on("session", (session: ServerHttp2Session) => {
				this.#sessions.add(session);
				session.once("close", () => this.#sessions.delete(session));
			});
		}

		// A listener for each connection costs, so only where it is needed:
		// the HTTP/2 connections are few and live long.
		if (this.#drop || this.options.http2) {
			this.node.on("connection", (socket: Socket) => {
				this.#sockets.add(socket);
				socket.once("close", () => this.#sockets.delete(socket));
			});
		}

		if (this.#drop && this.isSecure) {
			this.node.on("secureConnection", (socket: Socket) => {
				this.#secured.add(socket);
				socket.once("close", () => this.#secured.delete(socket));
			});
		}
	}
}

// `node:https` and `node:http2` take 2 ms each to load, so they are loaded
// by the server that needs them.
function createNative(
	options: ServerOptions,
	secure: boolean,
	native: ServerOptionsOfHttps,
	listener: (req: any, res: any) => void,
): NativeServer {
	if (!secure && !options.http2) {
		return createServer({ ...native, ...upgradeOptions }, listener);
	}

	const require = createRequire(import.meta.url);
	const keys = options.tls ? keysOf(options.tls) : {};

	if (options.http2) {
		const http2 = require("node:http2") as typeof import("node:http2");
		// What Node takes for a server of `node:http` and not for one of
		// `node:http2` is passed over there.
		const forHttp2 = native as import("node:http2").SecureServerOptions;
		return secure
			? http2.createSecureServer(
					{ ...forHttp2, ...keys, allowHTTP1: true },
					listener,
				)
			: http2.createServer(forHttp2, listener);
	}

	const https = require("node:https") as typeof import("node:https");
	return https.createServer(
		{ ...native, ...keys, ...upgradeOptions },
		listener,
	);
}

// Of the requests that ask for another protocol, only those for a
// WebSocket go to the listener of `upgrade`. The others stay requests as
// any other: one that asks for HTTP/2 on the way, which some clients send
// with a body. (Node 22.23 and 24.15 have the option, and the types of
// the Node that this is checked against do not. A Node without it sends
// all of them there, and so does a server of `node:http2`, which does not
// take the option: but that one speaks HTTP/1.1 with TLS alone, where no
// client asks for HTTP/2 this way.)
const upgradeOptions = {
	shouldUpgradeCallback: (req: IncomingMessage): boolean =>
		req.headers.upgrade?.toLowerCase() === "websocket",
} as ServerOptionsOfNode;

function closeIdleConnections(server: NativeServer): void {
	// The same gap in the types as for `closeAllConnections`.
	(server as { closeIdleConnections?: () => void }).closeIdleConnections?.();
}

// Only what was given: a key that is not in `tls` may be among the options
// of Node.
function keysOf(tls: TlsOptions) {
	const keys: Pick<ServerOptionsOfHttps, (typeof KEYS)[number]> = {
		key: bufferize(tls.key),
		cert: bufferize(tls.cert),
	};
	if (tls.ca !== undefined) keys.ca = bufferize(tls.ca);
	if (tls.passphrase !== undefined) keys.passphrase = tls.passphrase;
	return keys;
}

function bufferize(
	key: string | Uint8Array | Array<string | Uint8Array> | undefined,
): string | Buffer | Array<string | Buffer> | undefined {
	return Array.isArray(key)
		? (key.map(bufferizeOne) as Array<string | Buffer>)
		: bufferizeOne(key);
}

function bufferizeOne(
	key: string | Uint8Array | undefined,
): string | Buffer | undefined {
	if (typeof key === "string" || !key || Buffer.isBuffer(key)) return key;
	return Buffer.from(key);
}
