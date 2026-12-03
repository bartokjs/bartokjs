import { Buffer } from "node:buffer";
import { createServer, type Server as HttpServer } from "node:http";
import type {
	Http2SecureServer,
	Http2Server,
	ServerHttp2Session,
} from "node:http2";
import type { Server as HttpsServer } from "node:https";
import { createRequire } from "node:module";
import type { Socket } from "node:net";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { AbstractServer, portOf } from "./abstract-server.ts";
import type { ServeFn, ServerOptions, TlsOptions } from "./serve-interface.ts";

/** The options of `serve()` on `node:http`, `node:https` and `node:http2`. */
export interface NodeServerOptions extends ServerOptions {
	/**
	 * When the server closes, also closes the connections on which nothing
	 * was ever sent. A browser opens such connections ahead of time, and
	 * `node:http` waits for them when it closes, as long as the time of
	 * `gracefulShutdown` allows.
	 *
	 * Off by default: it costs a listener for each connection, 1 to 3 percent
	 * under load when it was measured. Worth it for a server that browsers
	 * talk to directly.
	 */
	dropPreRequestSockets?: boolean;
	/** The adapter's option of the same name: see `createNodeListener`. */
	lazyAbort?: boolean;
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
	// Every open HTTP/2 session.
	#sessions = new Set<ServerHttp2Session>();

	constructor(...args: ConstructorParameters<typeof AbstractServer>) {
		super(...args);

		const listener = createNodeListener(this.handler, {
			lazyAbort: this.options.lazyAbort,
			onUnhandledError: this.options.onUnhandledError,
			waitUntil: this.waitUntil,
		});

		this.#native = createNative(this.options, listener);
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
		// It also waits for a connection on which no request was sent yet,
		// which is not one "between two requests". One that has read nothing
		// can be closed safely, if the option says so.
		const drop = this.options.dropPreRequestSockets;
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
	}

	protected override forceCloseConnections(): void {
		if (this.options.http2) {
			// An HTTP/2 server has nothing that closes its connections.
			for (const socket of this.#sockets) socket.destroy();
		} else {
			(this.#native as HttpServer).closeAllConnections();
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
		if (this.options.dropPreRequestSockets || this.options.http2) {
			this.#native.on("connection", (socket: Socket) => {
				this.#sockets.add(socket);
				socket.once("close", () => this.#sockets.delete(socket));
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
	if (!tls && !options.http2) return createServer(listener);

	const require = createRequire(import.meta.url);

	if (options.http2) {
		const http2 = require("node:http2") as typeof import("node:http2");
		return tls
			? http2.createSecureServer({ ...keysOf(tls), allowHTTP1: true }, listener)
			: http2.createServer(listener);
	}

	const https = require("node:https") as typeof import("node:https");
	return https.createServer(keysOf(tls!), listener);
}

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
