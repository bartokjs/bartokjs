import {
	FetchRequest,
	targetOfRawUrl,
} from "../adapter-fetch/fetch-request.ts";
import { fail, toWebResponse } from "../adapter-fetch/fetch-response.ts";
import { printError, type Handler } from "../composer.ts";
import {
	clientAddress,
	type BaseContext,
	type RequestOwner,
} from "../request.ts";
import type { SerializedResponse } from "../response.ts";

/**
 * Fetch event that Fastly Compute passes to a service for each request, as
 * far as the adapter uses it. The `FetchEvent` of `@fastly/js-compute` is
 * compatible with it.
 */
export interface FastlyFetchEvent {
	readonly request: Request;
	readonly client: {
		readonly address: string;
		/**
		 * TLS version that the client connected with, or `null` without TLS.
		 */
		readonly tlsProtocol?: string | null;
	};
	respondWith(response: Response | PromiseLike<Response>): void;
	waitUntil(promise: Promise<unknown>): void;
}

/** The `adapter` of a request of the Fastly adapter. */
export interface FastlyAdapter {
	readonly name: "fastly";
	/**
	 * The event's request. Reading its body takes the body away from
	 * Bartok.
	 */
	readonly request: Request;
	/**
	 * Fetch event of this request. Its `waitUntil` belongs to this request.
	 */
	readonly event: FastlyFetchEvent;
}

// By the package's name: see the note in the Node adapter.
declare module "bartokjs" {
	interface Adapters {
		fastly: FastlyAdapter;
	}
}

export interface FastlyListenerOptions {
	/**
	 * Scheme of every request. By default, the scheme is `"https"` for a
	 * client that connected with TLS, as the event reports, and `"http"`
	 * otherwise.
	 */
	scheme?: "http" | "https";
	/**
	 * Receives the errors that happen while a response is being sent, such
	 * as a header that the platform rejected, and the errors that a request
	 * reports, with the request context.
	 *
	 * Without this option, those errors go to the handler's
	 * `onUnhandledError`, and are printed with `console.error` if the handler
	 * has none. If the handler has no `onUnhandledError`, this function also
	 * receives the errors that happen while the handler runs. Setting one of
	 * the two is enough to receive every error.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
}

/**
 * Creates the fetch event listener of a Fastly Compute service from a
 * handler:
 *
 * ```ts
 * addEventListener("fetch", createFastlyListener(app.createHandler()));
 * ```
 *
 * - The client's address comes from the event.
 * - `request.waitUntil()` calls the event's `waitUntil`.
 * - The request's `adapter` has the event as `event`.
 * - A request has no `abortSignal`, and its `aborted` stays `false`. The
 *   platform has no signals, and does not notify a service when the client
 *   disconnects.
 * - There is no `closingSignal`.
 *
 * A service starts from scratch for every request, from a snapshot of its
 * modules that is taken when it is built. Module-level state is reset to
 * that snapshot for each request.
 */
export function createFastlyListener(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: FastlyListenerOptions = {},
): (event: FastlyFetchEvent) => void {
	const respond = createFastlyHandler(handler, options);

	return (event) => {
		event.respondWith(respond(event));
	};
}

/**
 * Creates a function from a handler that returns the response for a
 * Fastly Compute fetch event, and leaves `event.respondWith()` to the
 * caller:
 *
 * ```ts
 * const respond = createFastlyHandler(app.createHandler());
 *
 * addEventListener("fetch", (event) => {
 * 	event.respondWith(
 * 		fromSomewhereElse(event.request).then(
 * 			(response) => response ?? respond(event),
 * 		),
 * 	);
 * });
 * ```
 *
 * Use it in a service that gets some of its responses from another
 * source, and in a tool that calls the service with an event and needs the
 * response. Requests are the same as with `createFastlyListener()`, which
 * passes this function's result to `event.respondWith()`.
 */
export function createFastlyHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: FastlyListenerOptions = {},
): (event: FastlyFetchEvent) => Response | Promise<Response> {
	// An error goes to one place, as in every adapter: what goes wrong in a
	// run to the handler's own `onUnhandledError`, and to the one here when
	// the handler has none; what goes wrong here, and what a request
	// reports, the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const owner: RequestOwner = {
		// Never asked: every request has the `waitUntil` of its own event.
		waitUntil: () => {},
		reportError: (error, request) => report(error, { request }),
		handler,
	};

	const scheme = options.scheme;

	// Done when the service is built, which is what makes it free: whatever
	// waits for the first request is paid for by every request here.
	handler.prepare(["request"]);

	return respond;

	function respond(event: FastlyFetchEvent): Response | Promise<Response> {
		const webRequest = event.request;

		// The platform puts the `Host` header into the URL as it came.
		const target = targetOfRawUrl(
			webRequest.url,
			webRequest.headers.get("host"),
		);
		if (!target) return new Response(null, { status: 400 });

		const method = webRequest.method;

		const ctx = handler.createContext();

		// The composer turns every error into a response. What can still throw
		// is making a `Response` of one: the platform checks the status and
		// the headers there.
		try {
			ctx.request = new FastlyRequest(
				webRequest,
				owner,
				scheme ?? (event.client.tlsProtocol ? "https" : "http"),
				event,
				target.path,
				target.queryString,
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
	}
}

class FastlyRequest extends FetchRequest {
	readonly scheme: "http" | "https";
	#event: FastlyFetchEvent;
	#adapter: FastlyAdapter | undefined;

	constructor(
		request: Request,
		owner: RequestOwner,
		scheme: "http" | "https",
		event: FastlyFetchEvent,
		path: string,
		queryString: string,
	) {
		super(request, owner, path, queryString);
		this.scheme = scheme;
		this.#event = event;
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): FastlyAdapter {
		return (this.#adapter ??= {
			name: "fastly",
			request: this.request,
			event: this.#event,
		});
	}

	get remoteAddress(): string | null {
		const address = this.#event.client.address;
		return address ? clientAddress(address) : null;
	}

	protected override keep(promise: Promise<unknown>): void {
		this.#event.waitUntil(promise);
	}
}
