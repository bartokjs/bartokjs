import {
	createDenoHandler,
	type DenoServeInfo,
} from "../adapter-deno/deno-handler.ts";
import { fail, reportedErrors } from "../adapter-fetch/fetch-response.ts";
import { printError } from "../composer.ts";
import type { ForwardingOptions } from "../forwarding.ts";
import {
	AbstractServer,
	forwardingOf,
	hostnameOf,
	IN_SECOND,
	portOf,
	refuseOwned,
	unixOf,
} from "./abstract-server.ts";
import type { Servable, Server, ServerOptions } from "./serve-interface.ts";

// What is used of Deno, in place of Deno's own types: see the adapter.
declare const Deno: {
	serve(
		options: {
			[option: string]: unknown;
			hostname?: string;
			port?: number;
			reusePort?: boolean;
			signal?: AbortSignal;
			onListen?(
				address:
					| { transport?: "tcp"; hostname: string; port: number }
					| { transport: "unix"; path: string },
			): void;
			onError?(error: unknown): Response;
			key?: unknown;
			cert?: unknown;
		},
		handler: (
			request: Request,
			info: DenoServeInfo,
		) => Response | Promise<Response>,
	): NativeServer;
};

interface NativeServer {
	readonly finished: Promise<void>;
	shutdown(): Promise<void>;
}

// What `Deno.serve` takes and what it returns, by Deno's own types, in a
// program that has them: nothing of Deno is named here, so a program
// without them is given none.
type OptionsOfDeno = typeof globalThis extends {
	Deno: { serve(options: infer Options, ...rest: any[]): any };
}
	? Options
	: never;
type ServerOfDeno = typeof globalThis extends {
	Deno: { serve(...args: any[]): infer Native };
}
	? Native
	: NativeServer;

// `Omit` for each of several shapes, which `Deno.serve` has.
type Without<Type, Keys extends PropertyKey> = Type extends unknown
	? Omit<Type, Keys>
	: never;

/** Bartok's own option of `serve()` on Deno. */
export interface DenoOwnServerOptions {
	/** The adapter's option of the same name. See `createDenoHandler`. */
	lazyAbort?: boolean;
}

/**
 * Options of `serve()` that only Deno supports, in the third argument of
 * the `serve()` of `bartokjs/deno`.
 *
 * Besides Bartok's own option, these are the options of `Deno.serve`
 * (`tcpBacklog`, `keyFormat`, …), typed by Deno's own types when the
 * program has them, and accepting anything when it does not.
 *
 * The options that `serve()` sets itself are not among them, and `serve()`
 * throws if one is given: the address to listen on, the request and error
 * handlers, and the signal that stops the server. `key` and `cert` can be
 * given here instead of in `tls`, but not in both places.
 */
export type DenoServerOptions = DenoOwnServerOptions &
	([OptionsOfDeno] extends [never]
		? { [option: string]: unknown }
		: Without<OptionsOfDeno, keyof typeof OWNED>);

// What `serve()` says itself, and so refuses among the options of Deno.
const OWNED = {
	port: IN_SECOND,
	hostname: IN_SECOND,
	reusePort: IN_SECOND,
	tls: IN_SECOND,
	http2: IN_SECOND,
	handler: "serve() handles the requests itself",
	onError: "serve() handles the errors itself, with onUnhandledError",
	onListen: "serve() has onListening, in the second argument",
	signal: "serve() closes the server itself, with server.close()",
	path: "serve() takes it as unix, in the second argument",
};

/**
 * Starts a server on `Deno.serve` for an app or a handler.
 *
 * Deno supports a single key and a single certificate in `tls`. `serve()`
 * throws for `ca`, for `passphrase`, and for more than one key or
 * certificate.
 *
 * The third argument has the options that only Deno supports. See
 * `DenoServerOptions`. Deno's own server is `server.deno`.
 */
export function serve(
	app: Servable,
	options: ServerOptions = {},
	platform: DenoServerOptions = {},
): Server & { readonly deno: ServerOfDeno } {
	const tls = options.tls;
	if (tls) {
		if (tls.ca !== undefined) {
			throw new Error(
				"Deno does not support the ca option of tls (client certificates)",
			);
		}
		if (tls.passphrase !== undefined) {
			throw new Error(
				"Deno does not support the passphrase option of tls: decrypt the key first",
			);
		}
		if (Array.isArray(tls.key) && tls.key.length !== 1) {
			throw new Error("Deno only supports a single key");
		}
		if (Array.isArray(tls.cert) && tls.cert.length !== 1) {
			throw new Error("Deno only supports a single certificate");
		}
	}

	refuseOwned(platform, "Deno", OWNED);
	const own = platform as { key?: unknown; cert?: unknown };
	if (tls && (own.key !== undefined || own.cert !== undefined)) {
		throw new TypeError(
			"serve(): the key and the certificate are set twice, in tls and in Deno's options: set them in only one of them",
		);
	}

	// Deno would serve it without TLS, and say nothing.
	if (
		options.unix !== undefined &&
		(tls || own.key !== undefined || own.cert !== undefined)
	) {
		throw new Error(
			"Deno does not support TLS on a Unix domain socket: remove tls or unix",
		);
	}

	return new DenoServer(app, options, platform);
}

class DenoServer extends AbstractServer {
	override readonly runtime = "deno" as const;

	#server: NativeServer | null = null;
	#abortController = new AbortController();

	constructor(
		app: Servable,
		options: ServerOptions,
		platform: DenoServerOptions,
	) {
		const tls = options.tls;
		const { lazyAbort, ...native } = platform;
		const secure = !!tls || (native as { key?: unknown }).key !== undefined;
		super(app, options, secure);
		// Not in the `try`: what is wrong with these is thrown.
		const forwarding = forwardingOf(options);
		const unix = unixOf(options);

		const start = (): void => {
			let server: NativeServer;
			try {
				server = this.#listen(native, forwarding, unix, lazyAbort, secure);
			} catch (error) {
				// `ready` says that the server could not listen, as on the
				// other runtimes: `serve()` does not throw for it.
				this.onNativeListenError(error, start);
				return;
			}

			this.#server = server;
			// Settles when the server is over, by `shutdown()` or by the
			// signal.
			const onFinished = () => this.onNativeClose();
			void server.finished.then(onFinished, onFinished);
		};
		// Before the server listens: a signal that comes between the two
		// would end the process as a signal does.
		this.installGracefulShutdown();
		start();
	}

	#listen(
		native: object,
		forwarding: ForwardingOptions,
		unix: string | undefined,
		lazyAbort: boolean | undefined,
		secure: boolean,
	): NativeServer {
		const options = this.options;
		const tls = options.tls;
		const own = options.onUnhandledError;
		return Deno.serve(
			{
				...native,

				...(unix === undefined
					? {
							hostname: hostnameOf(options.hostname),
							port: portOf(options.port),
							reusePort: options.reusePort,
						}
					: { path: unix }),
				signal: this.#abortController.signal,
				// With this Deno does not log a line of its own.
				onListen: (address) => {
					this.onNativeListening(
						address.transport === "unix"
							? { hostname: "", port: 0, unix: address.path }
							: { hostname: address.hostname, port: address.port },
					);
				},
				// What Deno tells when the body of a response fails while it
				// is sent. The adapter has reported it already when the body
				// was one that it reads itself. A web stream that a handler
				// made is read by Deno, and this is where its error is heard
				// of. Without this Deno prints both.
				onError: (error) =>
					typeof error === "object" &&
					error !== null &&
					reportedErrors.has(error)
						? new Response(null, { status: 500 })
						: fail(error, own ?? printError, undefined),
				...(tls
					? { key: stringifyPem(tls.key), cert: stringifyPem(tls.cert) }
					: {}),
			},
			createDenoHandler(this.handler, {
				...forwarding,
				unixSocket: unix !== undefined,
				// The server knows how it listens: the adapter does not
				// have to learn it from the requests.
				scheme: secure ? "https" : "http",
				lazyAbort,
				onUnhandledError: own,
				waitUntil: this.waitUntil,
				closingSignal: this.closingSignal,
			}),
		);
	}

	/** Server that `Deno.serve` returned. */
	get deno(): ServerOfDeno {
		if (!this.#server) {
			throw new Error(
				"Deno's server does not exist, because it failed to start: `ready` is rejected with the reason",
			);
		}
		return this.#server as ServerOfDeno;
	}

	// `finished` tells when either way is done.
	protected override closeNative(force: boolean): void {
		if (force) {
			// Deno has no way to close the open connections alone. The
			// signal ends the whole server, and them with it.
			this.#abortController.abort();
		} else {
			// Waits for the requests in flight.
			void this.#server?.shutdown();
		}
	}

	protected override forceCloseConnections(): void {
		// After `shutdown()` Deno has nothing that closes the connections
		// still open: the signal then fails with an error that nothing can
		// catch (`BadResource`, Deno 2.9.8). The server is said to be closed
		// as it is. It takes no new connections; the open ones end when their
		// requests do, or with the process, which is what follows a signal.
		this.onNativeClose();
	}
}

function stringifyPem(
	value: string | Uint8Array | Array<string | Uint8Array>,
): string {
	const single = Array.isArray(value) ? value[0]! : value;
	return typeof single === "string" ? single : new TextDecoder().decode(single);
}
