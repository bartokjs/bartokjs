import {
	createDenoHandler,
	type DenoServeInfo,
} from "../adapter-deno/deno-handler.ts";
import { fail, reportedErrors } from "../adapter-fetch/fetch-response.ts";
import { printError } from "../composer.ts";
import { AbstractServer, forwardingOf, portOf } from "./abstract-server.ts";
import type { ServeFn, ServerOptions } from "./serve-interface.ts";

// What is used of Deno, in place of Deno's own types: see the adapter.
declare const Deno: {
	serve(
		options: {
			hostname?: string;
			port?: number;
			reusePort?: boolean;
			signal?: AbortSignal;
			onListen?(address: { hostname: string; port: number }): void;
			onError?(error: unknown): Response;
			key?: string;
			cert?: string;
		},
		handler: (
			request: Request,
			info: DenoServeInfo,
		) => Response | Promise<Response>,
	): { readonly finished: Promise<void>; shutdown(): Promise<void> };
};

/** The options of `serve()` on `Deno.serve`. */
export interface DenoServerOptions extends ServerOptions {
	/** The adapter's option of the same name: see `createDenoHandler`. */
	lazyAbort?: boolean;
}

/**
 * Starts a server on `Deno.serve` for an app or a handler.
 *
 * Of the `tls` options Deno takes one key and one certificate: `serve()`
 * throws for `ca`, for `passphrase`, and for more than one of either.
 */
export const serve: ServeFn<DenoServerOptions> = (app, options = {}) => {
	const tls = options.tls;
	if (tls) {
		if (tls.ca !== undefined) {
			throw new Error(
				"Deno does not take the ca option of tls (certificates of clients)",
			);
		}
		if (tls.passphrase !== undefined) {
			throw new Error(
				"Deno does not take the passphrase option of tls: decrypt the key first",
			);
		}
		if (Array.isArray(tls.key) && tls.key.length !== 1) {
			throw new Error("Deno takes one key: give a single one");
		}
		if (Array.isArray(tls.cert) && tls.cert.length !== 1) {
			throw new Error("Deno takes one certificate: give a single one");
		}
	}

	return new DenoServer(app, options);
};

class DenoServer extends AbstractServer<DenoServerOptions> {
	override readonly runtime = "deno" as const;

	#server: ReturnType<typeof Deno.serve> | null = null;
	#abortController = new AbortController();

	constructor(
		...args: ConstructorParameters<typeof AbstractServer<DenoServerOptions>>
	) {
		super(...args);
		const options = this.options;
		const tls = options.tls;
		const own = options.onUnhandledError;
		// Not in the `try`: what is wrong with these is thrown.
		const forwarding = forwardingOf(options);

		try {
			this.#server = Deno.serve(
				{
					hostname: options.hostname,
					port: portOf(options.port),
					reusePort: options.reusePort,
					signal: this.#abortController.signal,
					// With this Deno does not log a line of its own.
					onListen: (address) => {
						this.onNativeListening({
							hostname: address.hostname,
							port: address.port,
						});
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
					// The server knows how it listens: the adapter does not
					// have to learn it from the requests.
					scheme: tls ? "https" : "http",
					lazyAbort: options.lazyAbort,
					onUnhandledError: own,
					waitUntil: this.waitUntil,
					closingSignal: this.closingSignal,
				}),
			);
		} catch (error) {
			// `ready` says that the server could not listen, as on the other
			// runtimes: `serve()` does not throw for it.
			this.onNativeError(error);
			return;
		}

		// Settles when the server is over, by `shutdown()` or by the signal.
		const onFinished = () => this.onNativeClose();
		void this.#server.finished.then(onFinished, onFinished);

		this.installGracefulShutdown();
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
