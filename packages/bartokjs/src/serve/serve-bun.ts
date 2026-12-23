import {
	bunWebSocket,
	createBunHandler,
	type BunServer,
} from "../adapter-bun/bun-handler.ts";
import { fail } from "../adapter-fetch/fetch-response.ts";
import { printError } from "../composer.ts";
import type { ForwardingOptions } from "../forwarding.ts";
import {
	AbstractServer,
	forwardingOf,
	IN_SECOND,
	portOf,
	refuseOwned,
	unixOf,
} from "./abstract-server.ts";
import type { Servable, Server, ServerOptions } from "./serve-interface.ts";

// What is used of Bun, in place of Bun's own types: see the adapter.
declare const Bun: {
	serve(options: {
		[option: string]: unknown;
		fetch(request: Request, server: BunServer): Response | Promise<Response>;
		error?(error: unknown): Response;
		websocket?: object;
		hostname?: string;
		port?: number;
		reusePort?: boolean;
		ipv6Only?: boolean;
		tls?: unknown;
		http2?: boolean;
	}): NativeServer;
};

type NativeServer = BunServer & {
	readonly hostname?: string;
	readonly port?: number;
	stop(closeActiveConnections?: boolean): Promise<void>;
};

// What `Bun.serve` takes and what it returns, by Bun's own types, in a
// program that has them: nothing of Bun is named here, so a program without
// them is given none.
type OptionsOfBun = typeof globalThis extends {
	Bun: { serve(options: infer Options, ...rest: any[]): any };
}
	? Options
	: never;
type ServerOfBun = typeof globalThis extends {
	Bun: { serve(...args: any[]): infer Native };
}
	? Native
	: BunServer;

// `Omit` for each of several shapes, which `Bun.serve` has.
type Without<Type, Keys extends PropertyKey> = Type extends unknown
	? Omit<Type, Keys>
	: never;

/**
 * Those options of `serve()` on Bun that Bartok reads as well, or takes a
 * part of. They are the same in a program without Bun's types.
 */
export interface BunOwnServerOptions {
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
	 * slowly needs more than the default. For a stream of server-sent
	 * events Bartok turns it off.
	 */
	idleTimeout?: number;
	/**
	 * Bun's limits for the WebSockets of the server, which it has for all
	 * of them together: `maxPayloadLength`, `idleTimeout`,
	 * `backpressureLimit`, `closeOnBackpressureLimit`, `sendPings`,
	 * `perMessageDeflate`, and what else `Bun.serve` takes in its
	 * `websocket`. Its functions are Bartok's own: `serve()` throws for one.
	 */
	websocket?: [OptionsOfBun] extends [{ websocket?: infer WebSocket }]
		? Omit<NonNullable<WebSocket>, (typeof EVENTS)[number]>
		: {
				[option: string]: unknown;
				maxPayloadLength?: number;
				idleTimeout?: number;
				backpressureLimit?: number;
				closeOnBackpressureLimit?: boolean;
				sendPings?: boolean;
				perMessageDeflate?: boolean | object;
			};
}

/**
 * The options of `serve()` that Bun alone has: the third argument of the
 * `serve()` of `bartokjs/bun`.
 *
 * It is what `Bun.serve` takes (`development`, `id`, `http3`, …), by Bun's
 * own types where the program has them (`@types/bun`), and anything where
 * it has not.
 *
 * What `serve()` says itself is not among them, and `serve()` throws for
 * it: where the server listens, what handles a request and an error, and
 * `routes`, which would answer in place of the app. `tls` can be given here
 * in the form that Bun alone takes, with what `tls` of `serve()` does not
 * have (`serverName`, a file of Bun for a key): each key of it in one of
 * the two places.
 */
export type BunServerOptions = BunOwnServerOptions &
	([OptionsOfBun] extends [never]
		? { [option: string]: unknown }
		: Without<OptionsOfBun, keyof BunOwnServerOptions | keyof typeof OWNED>);

// What `serve()` says itself, and so refuses among the options of Bun.
const OWNED = {
	port: IN_SECOND,
	hostname: IN_SECOND,
	reusePort: IN_SECOND,
	ipv6Only: IN_SECOND,
	http2: IN_SECOND,
	fetch: "serve() handles the requests itself",
	error: "serve() handles the errors itself, with onUnhandledError",
	routes: "they would answer in place of the app",
	unix: IN_SECOND,
};

// The functions of `websocket`, which are those of `bunWebSocket`.
const EVENTS = ["message", "open", "close", "drain", "ping", "pong"] as const;

/**
 * Starts a server on `Bun.serve` for an app or a handler.
 *
 * The third argument has what Bun alone takes: see `BunServerOptions`. The
 * server of Bun is `server.bun`.
 */
export function serve(
	app: Servable,
	options: ServerOptions = {},
	platform: BunServerOptions = {},
): Server & { readonly bun: ServerOfBun } {
	refuseOwned(platform, "Bun", OWNED);
	if (platform.websocket) {
		refuseOwned(
			platform.websocket,
			"Bun's websocket",
			Object.fromEntries(
				EVENTS.map((name) => [name, "its functions are those of serve()"]),
			),
		);
	}

	return new BunServerImpl(app, options, platform, tlsOf(options, platform));
}

// The `tls` that `Bun.serve` is given: that of `serve()`, that of the
// options of Bun, or the two as one where neither has a key of the other.
function tlsOf(options: ServerOptions, platform: BunServerOptions): unknown {
	const shared = options.tls;
	const own = (platform as { tls?: unknown }).tls;
	if (!shared || own === undefined || own === null) return shared ?? own;

	if (typeof own !== "object" || Array.isArray(own)) {
		throw new TypeError(
			"serve(): tls is given twice, in the second argument and as a list in Bun's options: put all of it in the list",
		);
	}
	for (const key in shared) {
		if (
			shared[key as keyof typeof shared] !== undefined &&
			(own as Record<string, unknown>)[key] !== undefined
		) {
			throw new TypeError(
				`serve(): ${key} is given twice, in tls and in the tls of Bun's options: give it in only one of them`,
			);
		}
	}
	return { ...own, ...shared };
}

class BunServerImpl extends AbstractServer {
	override readonly runtime = "bun" as const;

	#server: NativeServer | null = null;

	constructor(
		app: Servable,
		options: ServerOptions,
		platform: BunServerOptions,
		tls: unknown,
	) {
		super(app, options, !!tls);
		// Not in the `try`: what is wrong with these is thrown.
		const forwarding = forwardingOf(options);
		const unix = unixOf(options);

		const start = (): void => {
			let server: NativeServer;
			try {
				server = this.#listen(platform, forwarding, unix, tls);
			} catch (error) {
				// `ready` says that the server could not listen, as on the
				// other runtimes: `serve()` does not throw for it.
				this.onNativeListenError(error, start);
				return;
			}

			this.#server = server;
			// `Bun.serve` listens when it returns.
			this.onNativeListening(
				unix === undefined
					? { hostname: server.hostname ?? "", port: server.port ?? 0 }
					: { hostname: "", port: 0, unix },
			);
		};
		// Before the server listens: a signal that comes between the two
		// would end the process as a signal does.
		this.installGracefulShutdown();
		start();
	}

	#listen(
		platform: BunServerOptions,
		forwarding: ForwardingOptions,
		unix: string | undefined,
		tls: unknown,
	): NativeServer {
		const options = this.options;
		const own = options.onUnhandledError;
		return Bun.serve({
			...platform,

			fetch: createBunHandler(this.handler, {
				...forwarding,
				unixSocket: unix !== undefined,
				maxRequestBodySize: platform.maxRequestBodySize,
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
			websocket: { ...platform.websocket, ...bunWebSocket },

			...(unix === undefined
				? {
						hostname: options.hostname,
						port: portOf(options.port),
						reusePort: options.reusePort,
						ipv6Only: options.ipv6Only,
					}
				: { unix }),
			tls,
			// Not said at all without it: Bun calls it experimental.
			...(options.http2 && { http2: true }),
		});
	}

	/** The server that `Bun.serve` returned. */
	get bun(): ServerOfBun {
		if (!this.#server) {
			throw new Error(
				"Bun's server does not exist, because it failed to start: `ready` is rejected with the reason",
			);
		}
		return this.#server as ServerOfBun;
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
