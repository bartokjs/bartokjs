import {
	bunWebSocket,
	createBunHandler,
	type BunServer,
} from "../adapter-bun/bun-handler.ts";
import { fail } from "../adapter-fetch/fetch-response.ts";
import { printError } from "../composer.ts";
import { AbstractServer, forwardingOf, portOf } from "./abstract-server.ts";
import type { ServeFn, ServerOptions, TlsOptions } from "./serve-interface.ts";

// What is used of Bun, in place of Bun's own types: see the adapter.
declare const Bun: {
	serve(options: {
		fetch(request: Request, server: BunServer): Response | Promise<Response>;
		error?(error: unknown): Response;
		websocket?: object;
		hostname?: string;
		port?: number;
		reusePort?: boolean;
		ipv6Only?: boolean;
		idleTimeout?: number;
		maxRequestBodySize?: number;
		tls?: TlsOptions;
	}): BunServer & {
		readonly hostname?: string;
		readonly port?: number;
		stop(closeActiveConnections?: boolean): Promise<void>;
	};
};

/** The options of `serve()` on `Bun.serve`. */
export interface BunServerOptions extends ServerOptions {
	/**
	 * The largest body of a request that the server lets through. The
	 * default is Bun's own, 128 MiB. Both Bun and the adapter are told, so a
	 * body parser that takes this much reads with Bun's own reader: see
	 * `createBunHandler`.
	 */
	maxRequestBodySize?: number;
	/**
	 * How many seconds a connection may be silent before Bun closes it: 10
	 * by default, 255 at most, and `0` for no limit. A response that is sent
	 * slowly, such as server-sent events, needs more than the default.
	 */
	idleTimeout?: number;
	/**
	 * Bun's limits for the WebSockets of the server, which it has for all
	 * of them together: `maxPayloadLength`, `idleTimeout`,
	 * `backpressureLimit`, `closeOnBackpressureLimit`, `sendPings`,
	 * `perMessageDeflate`, as `Bun.serve` takes them in its `websocket`.
	 */
	webSocket?: {
		maxPayloadLength?: number;
		idleTimeout?: number;
		backpressureLimit?: number;
		closeOnBackpressureLimit?: boolean;
		sendPings?: boolean;
		perMessageDeflate?: boolean | object;
	};
}

/** Starts a server on `Bun.serve` for an app or a handler. */
export const serve: ServeFn<BunServerOptions> = (app, options = {}) => {
	if (options.http2) {
		throw new Error(
			"Bun has no HTTP/2 server: remove the http2 option, or run on Node or Deno",
		);
	}

	return new BunServerImpl(app, options);
};

class BunServerImpl extends AbstractServer<BunServerOptions> {
	override readonly runtime = "bun" as const;

	#server: ReturnType<typeof Bun.serve> | null = null;

	constructor(
		...args: ConstructorParameters<typeof AbstractServer<BunServerOptions>>
	) {
		super(...args);
		const options = this.options;
		const own = options.onUnhandledError;
		// Not in the `try`: what is wrong with these is thrown.
		const forwarding = forwardingOf(options);

		try {
			this.#server = Bun.serve({
				fetch: createBunHandler(this.handler, {
					...forwarding,
					maxRequestBodySize: options.maxRequestBodySize,
					onUnhandledError: own,
					waitUntil: this.waitUntil,
					closingSignal: this.closingSignal,
				}),
				// What Bun asks when it cannot send what the adapter gave it,
				// which is a file that it cannot open: Bun opens a file when it
				// sends it. Without this Bun answers with a page of its own,
				// which says where the file is when Bun is not told that it
				// runs in production.
				error: (error) => fail(error, own ?? printError, undefined),
				// Bun upgrades no request on a server without these. A server
				// that never upgrades one pays nothing for them, as far as
				// that can be measured.
				websocket: { ...options.webSocket, ...bunWebSocket },

				hostname: options.hostname,
				port: portOf(options.port),
				reusePort: options.reusePort,
				ipv6Only: options.ipv6Only,
				idleTimeout: options.idleTimeout,
				maxRequestBodySize: options.maxRequestBodySize,
				tls: options.tls,
			});
		} catch (error) {
			// `ready` says that the server could not listen, as on the other
			// runtimes: `serve()` does not throw for it.
			this.onNativeError(error);
			return;
		}

		// `Bun.serve` listens when it returns.
		this.onNativeListening({
			hostname: this.#server.hostname ?? "",
			port: this.#server.port ?? 0,
		});
		this.installGracefulShutdown();
	}

	protected override closeNative(force: boolean): void {
		// Resolves when the requests in flight are answered, or at once when
		// the connections are closed with it.
		void this.#server?.stop(force).then(() => this.onNativeClose());
	}

	protected override forceCloseConnections(): void {
		// Closes the open connections as well, which lets the `stop()` of
		// `closeNative` resolve.
		void this.#server?.stop(true);
	}
}
