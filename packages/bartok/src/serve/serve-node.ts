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
import type { Server as HttpsServer } from "node:https";
import { createRequire } from "node:module";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import process from "node:process";
import {
	createNodeListener,
	createNodeUpgradeListener,
	type NodeListenerOptions,
} from "../adapter-node/node-listener.ts";
import { AbstractServer, forwardingOf, portOf } from "./abstract-server.ts";
import type { ServeFn, ServerOptions, TlsOptions } from "./serve-interface.ts";

/** The options of `serve()` on `node:http`, `node:https` and `node:http2`. */
export interface NodeServerOptions extends ServerOptions {
	/**
	 * When the server closes, also closes the connections on which nothing
	 * was ever sent. A browser opens such connections ahead of time, and
	 * `node:http` waits for them when it closes, as long as the time of
	 * `gracefulShutdown` allows. With `tls` the handshake is not counted:
	 * a connection that has done it and sent nothing else is closed too.
	 *
	 * Off by default: it costs a listener for each connection, 1 to 3 percent
	 * under load when it was measured. Worth it for a server that browsers
	 * talk to directly.
	 *
	 * Only before Node 26.4: from there on Node closes these connections
	 * itself when the server closes (nodejs/node#63470), and the option has
	 * nothing left to do. Node 22 and 24 do not have the change.
	 *
	 * It does nothing when this server runs on Bun: there a connection says
	 * that it has read nothing while its request is being answered
	 * (oven-sh/bun#28709, still so in Bun 1.4.5), and would be closed with it.
	 */
	dropPreRequestSockets?: boolean;
	/** The adapter's option of the same name: see `createNodeListener`. */
	lazyAbort?: boolean;
	/**
	 * Middleware of Node around the app, as Connect and Express have them:
	 * a list that runs before it, or `{ before, after }`. The adapter's
	 * option of the same name: see `createNodeListener`.
	 */
	middleware?: NodeListenerOptions["middleware"];
}

/**
 * Starts a server on `node:http` for an app or a handler, or on
 * `node:https` or `node:http2` if the options say so.
 */
export const serve: ServeFn<NodeServerOptions> = (app, options = {}) =>
	new NodeServer(app, options);

type NativeServer = HttpServer | HttpsServer | Http2Server | Http2SecureServer;

class NodeServer extends AbstractServer<NodeServerOptions> {
	override readonly runtime = "node" as const;

	#native: NativeServer;
	// Every open connection, only with `dropPreRequestSockets` or `http2`.
	#sockets = new Set<Socket>();
	// With `tls` and `dropPreRequestSockets`, what each connection is once
	// its handshake is done: a socket of its own, which counts what was read
	// of what the client said and not the handshake.
	#secured = new Set<Socket>();
	// Whether `dropPreRequestSockets` is on, and can be: not on Bun.
	#drop: boolean;
	// Every open HTTP/2 session.
	#sessions = new Set<ServerHttp2Session>();
	// Every open connection that a request for an upgrade came on: Node's
	// server no longer counts those among the ones that it can close.
	#upgraded = new Set<Duplex>();

	constructor(
		...args: ConstructorParameters<typeof AbstractServer<NodeServerOptions>>
	) {
		super(...args);
		this.#drop =
			this.options.dropPreRequestSockets === true && !process.versions.bun;

		const listenerOptions: NodeListenerOptions = {
			...forwardingOf(this.options),
			lazyAbort: this.options.lazyAbort,
			middleware: this.options.middleware,
			onUnhandledError: this.options.onUnhandledError,
			waitUntil: this.waitUntil,
			closingSignal: this.closingSignal,
		};
		const listener = createNodeListener(this.handler, listenerOptions);

		this.#native = createNative(this.options, listener);
		// A request for a WebSocket. An app without one answers it as it
		// answers any other request, and nothing is paid for a request that
		// asks for none. HTTP/2 has nothing of this form, so a server that
		// speaks it alone gets none: one with `tls` speaks HTTP/1.1 as well,
		// which is how a browser asks.
		if (!this.options.http2 || this.options.tls) {
			const onUpgrade = createNodeUpgradeListener(
				this.handler,
				listenerOptions,
			);
			this.#native.on(
				"upgrade",
				(req: IncomingMessage, socket: Duplex, head: Buffer) => {
					this.#upgraded.add(socket);
					socket.once("close", () => this.#upgraded.delete(socket));
					onUpgrade(req, socket, head);
				},
			);
		}
		this.#wireEvents();
		this.#native.listen({
			host: this.options.hostname,
			port: portOf(this.options.port),
			ipv6Only: this.options.ipv6Only,
			reusePort: this.options.reusePort,
		});
		this.installGracefulShutdown();
	}

	protected override closeNative(force: boolean): void {
		this.#native.close();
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
			closeIdleConnections(this.#native);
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
			(this.#native as HttpServer).closeAllConnections();
			for (const socket of this.#upgraded) socket.destroy();
		}
	}

	#wireEvents() {
		this.#native.on("listening", () => {
			const addr = this.#native.address() as { address: string; port: number };
			this.onNativeListening({ hostname: addr.address, port: addr.port });
		});

		this.#native.on("error", (error: Error) => {
			this.onNativeError(error);
		});

		this.#native.on("close", () => {
			this.onNativeClose();
		});

		if (this.options.http2) {
			this.#native.on("session", (session: ServerHttp2Session) => {
				this.#sessions.add(session);
				session.once("close", () => this.#sessions.delete(session));
			});
		}

		// A listener for each connection costs, so only where it is needed:
		// the HTTP/2 connections are few and live long.
		if (this.#drop || this.options.http2) {
			this.#native.on("connection", (socket: Socket) => {
				this.#sockets.add(socket);
				socket.once("close", () => this.#sockets.delete(socket));
			});
		}

		if (this.#drop && this.options.tls) {
			this.#native.on("secureConnection", (socket: Socket) => {
				this.#secured.add(socket);
				socket.once("close", () => this.#secured.delete(socket));
			});
		}
	}
}

// `node:https` and `node:http2` take 2 ms each to load, so they are loaded
// by the server that needs them.
function createNative(
	options: NodeServerOptions,
	listener: (req: any, res: any) => void,
): NativeServer {
	const tls = options.tls;
	if (!tls && !options.http2) return createServer(upgradeOptions, listener);

	const require = createRequire(import.meta.url);

	if (options.http2) {
		const http2 = require("node:http2") as typeof import("node:http2");
		return tls
			? http2.createSecureServer({ ...keysOf(tls), allowHTTP1: true }, listener)
			: http2.createServer(listener);
	}

	const https = require("node:https") as typeof import("node:https");
	return https.createServer({ ...keysOf(tls!), ...upgradeOptions }, listener);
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

function keysOf(tls: TlsOptions) {
	return {
		key: bufferize(tls.key),
		cert: bufferize(tls.cert),
		ca: bufferize(tls.ca),
		passphrase: tls.passphrase,
	};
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
