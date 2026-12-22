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
 * What the adapter uses of the second argument of a `Deno.serve` handler.
 *
 * It is not Deno's own type on purpose, as with the Bun adapter: a program
 * that only names this adapter should not need Deno's types. A program that
 * runs on Deno can have Deno's type in its place, with one line:
 *
 * ```ts
 * declare module "bartokjs/deno" {
 * 	interface DenoServeInfo extends Deno.ServeHandlerInfo {}
 * }
 * ```
 */
export interface DenoServeInfo {
	/** The address of the client: one with a `hostname` for TCP. */
	readonly remoteAddr: { readonly hostname?: string };
	/** Settles when the request is over. */
	readonly completed: Promise<void>;
}

/** What a request of the Deno adapter has as its `adapter`. */
export interface DenoAdapter {
	readonly name: "deno";
	/** What the handler of `Deno.serve` was given beside the request. */
	readonly info: DenoServeInfo;
	/**
	 * Deno's own request, for what needs it, such as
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
	 * How the server listens: `"https"` for one that was given a
	 * certificate. The default is `"http"`. Deno tells a handler nothing
	 * about it, and what the URL of a request says is the client's to
	 * choose, so it is not learned. `serve()` gives this itself.
	 */
	scheme?: "http" | "https";
	/**
	 * Whether the signal of a request is left alone until the program reads
	 * it. Defaults to `true`.
	 *
	 * Deno makes the signal of a request when it is first read, and one that
	 * is made after the client went away says so a moment later, not at
	 * once. So by default the first look at `aborted` says `false` for a
	 * client that left before anything looked. A look after the next
	 * `await` is right, and so is a listener on `abortSignal`, which is
	 * called then. A handler that decides by one look reads `abortSignal`
	 * or `aborted` when it starts.
	 *
	 * With `false` the adapter reads the signal for every request, and
	 * `aborted` is right whenever it is asked. That costs about 6 µs for
	 * each request on Deno 2.9, a third of a small one, and Deno prints its
	 * notice about the signal at the first request.
	 */
	lazyAbort?: boolean;
	/**
	 * Receives an error that left no response to send, such as a header that
	 * the platform refused or a body that failed while it was sent, and the
	 * errors that are reported for a request. Defaults to `console.error`.
	 *
	 * Deno is told of a body that fails as well, and gives the error to the
	 * `onError` of `Deno.serve`, which prints it unless it is given. That is
	 * also the one place that hears of the error of a web stream that a
	 * handler made its body, which Deno reads itself. `serve()` gives an
	 * `onError` that brings those here, and each error once.
	 *
	 * Without it they go to the `onUnhandledError` that the handler was made
	 * with, and are printed with `console.error` when it has none. And when
	 * the handler has none, this one is given what goes wrong in a run as
	 * well: so one of the two is enough to hear of everything.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext) => void;
	/**
	 * Receives each promise that a request is given with `waitUntil()`, so
	 * that who runs the server can wait for them before it ends. They never
	 * reject. Without it nobody keeps track of them. `serve()` gives this
	 * itself.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * What a request has as its `closingSignal`: a signal that is aborted
	 * when the server starts to close. `serve()` gives this itself.
	 */
	closingSignal?: AbortSignal;
}

/**
 * Turns a handler into the handler of `Deno.serve`:
 *
 * ```ts
 * Deno.serve(createDenoHandler(app.createHandler()));
 * ```
 *
 * Deno has no limit of its own for the body of a request: the limit of a
 * body parser is the only one.
 *
 * The signal of a request (`abortSignal`, `aborted`) is Deno's. Unless
 * Deno runs with `--unstable-no-legacy-abort`, it is also aborted when a
 * response has been sent, and Deno says so once when the signal is first
 * read. The adapter does not read it unless told to (see the option
 * `lazyAbort`).
 *
 * The promises of `waitUntil` go to the option of that name, and to nobody
 * without it. `serve()` starts the server as well, and keeps track of them.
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
