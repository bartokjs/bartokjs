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
 * The event that Fastly Compute gives a service for each request, as far as
 * it is used here. The `FetchEvent` of `@fastly/js-compute` fits.
 */
export interface FastlyFetchEvent {
	readonly request: Request;
	readonly client: {
		readonly address: string;
		/** The version of TLS that the client came with, or `null`. */
		readonly tlsProtocol?: string | null;
	};
	respondWith(response: Response | PromiseLike<Response>): void;
	waitUntil(promise: Promise<unknown>): void;
}

/** What a request of the Fastly adapter has as its `adapter`. */
export interface FastlyAdapter {
	readonly name: "fastly";
	/**
	 * The request of the event. Reading its body takes the body away from
	 * Bartok.
	 */
	readonly request: Request;
	/** The event of this request: its `waitUntil` is the request's own. */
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
	 * What a request has as its `scheme`. Without it, `"https"` for a client
	 * that came with TLS, as the event says, and `"http"` otherwise.
	 */
	scheme?: "http" | "https";
	/**
	 * Receives an error that left no response to send, such as a header that
	 * the platform refused, and the errors that are reported for a request,
	 * with the context of the request.
	 *
	 * Without it they go to the `onUnhandledError` that the handler was made
	 * with, and are printed with `console.error` when it has none. And when
	 * the handler has none, this one is given what goes wrong in a run as
	 * well: so one of the two is enough to hear of everything.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
}

/**
 * Turns a handler into the listener of a service on Fastly Compute:
 *
 * ```ts
 * addEventListener("fetch", createFastlyListener(app.createHandler()));
 * ```
 *
 * - The address of the client is the one that the event says.
 * - `request.waitUntil()` is the `waitUntil` of the event.
 * - The event is on the request's `adapter`, as `event`.
 * - A request has no `abortSignal`, and its `aborted` stays `false`: the
 *   platform has no signal, and tells nothing of a client that goes away.
 * - There is no `closingSignal`.
 *
 * A service is started anew for every request, from what its module was
 * when it was built: what the app keeps at the top of a module is what it
 * was then, for each request.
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
 * Turns a handler into a function that returns the response for an event
 * of Fastly Compute, and leaves `event.respondWith()` to the caller:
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
 * For a service that answers some requests with something else, and for a
 * tool that calls the service with an event and wants the response back.
 * A request is what it is for `createFastlyListener`, which is this
 * function with `event.respondWith()` around it.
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
