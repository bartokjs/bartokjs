import {
	FetchRequest,
	targetOfRawUrl,
} from "../adapter-fetch/fetch-request.ts";
import { fail, toWebResponse } from "../adapter-fetch/fetch-response.ts";
import { printError, type Handler } from "../composer.ts";
import {
	behindProxy,
	createForwarding,
	type ListenerForwardingOptions,
} from "../forwarding.ts";
import {
	clientAddress,
	type BaseContext,
	type RequestOwner,
} from "../request.ts";
import type { SerializedResponse } from "../response.ts";
import { DENO_WAYS } from "./ways.ts";

/**
 * Members of the second argument of a `Deno.serve` handler, as far as the
 * adapter uses them.
 *
 * This is deliberately not Deno's own type, as with the Bun adapter. A
 * program that only imports this adapter should not require Deno's types.
 * A program that runs on Deno can replace this type with Deno's:
 *
 * ```ts
 * declare module "bartokjs/deno" {
 * 	interface DenoServeInfo extends Deno.ServeHandlerInfo {}
 * }
 * ```
 */
export interface DenoServeInfo {
	/** The client's address, which has a `hostname` for TCP. */
	readonly remoteAddr: { readonly hostname?: string };
	/** Promise that settles when the request is complete. */
	readonly completed: Promise<void>;
}

/** The `adapter` of a request of the Deno adapter. */
export interface DenoAdapter {
	readonly name: "deno";
	/**
	 * Second argument that the `Deno.serve` handler received with the
	 * request.
	 */
	readonly info: DenoServeInfo;
	/**
	 * Deno's own request, for APIs that require it, such as
	 * `Deno.upgradeWebSocket()`. Reading its body takes the body away from
	 * Bartok.
	 */
	readonly request: Request;
}

// By the package's name: see the note in the Node adapter.
declare module "bartokjs" {
	interface Adapters {
		deno: DenoAdapter;
	}
}

export interface DenoHandlerOptions extends ListenerForwardingOptions {
	/**
	 * Scheme that the server listens with: `"https"` for a server with a
	 * certificate. Defaults to `"http"`. Deno does not pass the scheme to a
	 * handler, and the client controls what a request's URL says, so the
	 * adapter does not read it from there. `serve()` sets this option
	 * itself.
	 */
	scheme?: "http" | "https";
	/**
	 * Whether the adapter leaves a request's signal unread until the program
	 * reads it. Defaults to `true`.
	 *
	 * Deno creates a request's signal when it is first read. A signal that
	 * is created after the client disconnected reports it a moment later,
	 * not immediately. By default, the first read of `aborted` therefore
	 * returns `false` for a client that disconnected before anything read
	 * the signal. A read after the next `await` is correct, and a listener
	 * on `abortSignal` is called at that point. A handler that decides with
	 * a single check should read `abortSignal` or `aborted` when it starts.
	 *
	 * With `false`, the adapter reads the signal for every request, and
	 * `aborted` is correct whenever it is read. That costs about 6 µs per
	 * request on Deno 2.9, a third of the time of a small request. Deno then
	 * prints its notice about the signal at the first request.
	 */
	lazyAbort?: boolean;
	/**
	 * Receives the errors that happen while a response is being sent, such
	 * as a header that the platform rejected or a body that failed, and the
	 * errors that a request reports, with the request context.
	 *
	 * Deno also receives the error of a body that fails, and passes it to
	 * the `onError` of `Deno.serve`, which prints it by default. That
	 * `onError` is also the only place that receives the error of a web
	 * stream that a handler returned as the body, since Deno reads such a
	 * stream itself. `serve()` sets an `onError` that passes those errors to
	 * this function, each error once.
	 *
	 * Without this option, those errors go to the handler's
	 * `onUnhandledError`, and are printed with `console.error` if the handler
	 * has none. If the handler has no `onUnhandledError`, this function also
	 * receives the errors that happen while the handler runs. Setting one of
	 * the two is enough to receive every error.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
	/**
	 * Receives each promise that is passed to a request's `waitUntil()`, so
	 * that the program that runs the server can wait for them before it
	 * exits. The promises never reject. Without this option, nothing keeps
	 * track of them. `serve()` sets this option itself.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * Signal that requests have as their `closingSignal`, aborted when the
	 * server starts to close. `serve()` sets this option itself.
	 */
	closingSignal?: AbortSignal;
}

/**
 * Creates the handler of `Deno.serve` from a handler:
 *
 * ```ts
 * Deno.serve(createDenoHandler(app.createHandler()));
 * ```
 *
 * Deno has no request body limit of its own. The body parser's limit is
 * the only limit.
 *
 * A request's signal (`abortSignal`, `aborted`) is Deno's own. Unless Deno
 * runs with `--unstable-no-legacy-abort`, the signal is also aborted when
 * a response has been sent, and Deno prints a notice when the signal is
 * first read. The adapter does not read the signal unless `lazyAbort` is
 * `false`.
 *
 * The promises that are passed to `waitUntil()` go to the `waitUntil`
 * option, and nowhere without it. `serve()` also starts the server, and
 * keeps track of those promises.
 */
export function createDenoHandler(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: DenoHandlerOptions = {},
): (request: Request, info: DenoServeInfo) => Response | Promise<Response> {
	// An error goes to one place. What goes wrong in a run: to the handler's
	// own `onUnhandledError`, and to the one here when the handler has
	// none. What goes wrong here, while a response is made and sent, and
	// what a request reports: the other way round.
	const own = options.onUnhandledError;
	const report: (error: unknown, ctx: BaseContext) => void =
		own ?? handler.onUnhandledError ?? printError;

	const owner: RequestOwner = {
		waitUntil: options.waitUntil ?? (() => {}),
		reportError: (error, request) => report(error, { request }),
		handler,
		closingSignal: options.closingSignal,
		own: DENO_WAYS,
	};

	// How the server listens. No request says it: see `targetOfRawUrl`.
	const scheme = options.scheme ?? "http";

	const lazyAbort = options.lazyAbort !== false;

	// Behind a proxy the requests are of a class that says what the proxy
	// says. Which it is is settled here, once.
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(DenoRequest, forwarding)
		: DenoRequest;

	// Filling a prepared context is the fastest way in.
	handler.prepare(["request"]);

	return (webRequest, info) => {
		const target = targetOfRawUrl(
			webRequest.url,
			webRequest.headers.get("host"),
		);
		if (!target) return new Response(null, { status: 400 });

		// Deno makes the signal when it is first read, and one that is made
		// after the client left says so a moment later, not at once.
		if (!lazyAbort) void webRequest.signal;

		const method = webRequest.method;

		const ctx = handler.createContext();

		// The composer turns every error into a response. What can still throw
		// is making a `Response` of one: the platform checks the status and
		// the headers there, and a file is opened.
		try {
			ctx.request = new RequestClass(
				webRequest,
				info,
				owner,
				scheme,
				target.path,
				target.queryString,
			);
			const result = handler.run(ctx, own);

			return result instanceof Promise
				? result
						.then(
							(response) =>
								toWebResponse(response, method, report, ctx, DENO_WAYS),
							(error: unknown) => fail(error, report, ctx),
						)
						.catch((error: unknown) => fail(error, report, ctx))
				: toWebResponse(result, method, report, ctx, DENO_WAYS);
		} catch (error) {
			return fail(error, report, ctx);
		}
	};
}

export class DenoRequest extends FetchRequest {
	#scheme: "http" | "https";
	#info: DenoServeInfo;
	#adapter: DenoAdapter | undefined;

	constructor(
		request: Request,
		info: DenoServeInfo,
		owner: RequestOwner,
		scheme: "http" | "https",
		path: string,
		queryString: string,
	) {
		super(request, owner, path, queryString);
		this.#info = info;
		this.#scheme = scheme;
	}

	// An accessor, as the address and the host are: behind a proxy a class
	// on top of this one says another.
	get scheme(): "http" | "https" {
		return this.#scheme;
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): DenoAdapter {
		return (this.#adapter ??= {
			name: "deno",
			info: this.#info,
			request: this.request,
		});
	}

	// A server on a Unix socket has no address of a client.
	get remoteAddress(): string | null {
		const address = this.#info.remoteAddr.hostname;
		return address ? clientAddress(address) : null;
	}

	// Over HTTP/2 the host comes as `:authority`, and Deno gives such a
	// request no `Host` header: it puts the authority into the URL, after
	// checking that it is one. So without a header the host is the URL's.
	// A request of HTTP/1 without a `Host` has Deno's own there
	// (`localhost` and the port), and nothing tells the two apart.
	override get rawHost(): string {
		const header = this.request.headers.get("host");
		if (header !== null) return header;

		const url = this.request.url;
		const start = url.indexOf("://") + 3;
		const end = url.indexOf("/", start);
		return end === -1 ? url.slice(start) : url.slice(start, end);
	}
}
