import { printError, type Awaitable, type Handler } from "../composer.ts";
import {
	behindProxy,
	createForwarding,
	type ForwardingOptions,
} from "../forwarding.ts";
import {
	clientAddress,
	OWN_WAYS,
	type BaseContext,
	type OwnWays,
	type RequestOwner,
} from "../request.ts";
import type { SerializedResponse } from "../response.ts";
import {
	FetchRequest,
	hostOfUrl,
	targetOfCheckedUrl,
	targetOfRawUrl,
} from "./fetch-request.ts";
import { fail, handOn, toWebResponse } from "./fetch-response.ts";

/** What a request of the Fetch adapter has as its `adapter`. */
export interface FetchAdapter {
	readonly name: "fetch";
	/**
	 * The request that the handler was given. Reading its body takes the
	 * body away from Bartok.
	 */
	readonly request: Request;
	/**
	 * What the handler was given beside the request, as it came: the context
	 * of a platform that has one, and `undefined` otherwise.
	 */
	readonly platform: unknown;
	/**
	 * The runtime, where the conditions of the package said one when
	 * `bartokjs/fetch` was resolved (`bun`, `deno`, `workerd`), and
	 * `undefined` otherwise. Nothing is asked of the runtime for it. It is
	 * for what has a way of that runtime alone, as WebSockets have.
	 */
	readonly runtime: "bun" | "deno" | "workerd" | undefined;
}

// By the package's name: see the note in the Node adapter.
declare module "bartokjs" {
	interface Adapters {
		fetch: FetchAdapter;
	}
}

/**
 * The options of {@link createFetchHandler}. `Handed` is what its
 * `onNoRoute` may return: a `Response` unless it is said to be more, as
 * `FetchHandlerOptions<Context, Response | undefined>`.
 */
export interface FetchHandlerOptions<
	Platform = unknown,
	Handed extends Response | undefined | void = Response,
> extends ForwardingOptions {
	/**
	 * What a request has as its `scheme`. Without it, the scheme of the
	 * request's URL.
	 *
	 * Give it where the URL does not say how the client came: behind a
	 * proxy that ends TLS, and on a runtime that makes the URL of what the
	 * client wrote, as Deno does (its own adapter knows). An `origin` says
	 * the scheme as well, and comes first; so does a proxy that is believed
	 * (`proxy`), for a request that came through it.
	 */
	scheme?: "http" | "https";
	/**
	 * What a request has as its `remoteAddress`: a function that is given
	 * the request, and what the handler was given beside it, and says the
	 * address of the client when one of them tells. Without it the address
	 * is `null`.
	 *
	 * With `proxy`, this is the address of what connected, and the request
	 * has the one that the proxies say. A list of proxies that are believed
	 * needs it, to know who connected; a number of them does not.
	 */
	remoteAddress?: (request: Request, platform: Platform) => string | null;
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
	/**
	 * Receives each promise that a request is given with `waitUntil()`, so
	 * that who runs the handler can wait for them, or hand them to a
	 * platform that does. They never reject. Without it nobody keeps track
	 * of them.
	 *
	 * It is not asked when the handler was given, beside the request,
	 * something that has a `waitUntil` of its own: that one is the
	 * request's then.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * What a request has as its `closingSignal`: a signal that is aborted
	 * when the server starts to close.
	 */
	closingSignal?: AbortSignal;
	/**
	 * Where a request goes that no route takes, in place of the plain 404,
	 * 405 or 400 that the app would answer with by itself. It is given the
	 * request as it came, with its body unread unless a hook of the app
	 * read it, what the handler was given beside it, and that plain answer.
	 * What it returns is what the function returns:
	 *
	 * - a `Response`, such as that of a fetch to an origin, or the one that
	 *   a platform has for "carry on" (`next()` of `@vercel/functions`);
	 * - nothing, for a platform that takes that for "carry on", as Netlify
	 *   and Vercel do for what runs in front of a site.
	 *
	 * The plain answer is for one that asks elsewhere and finds nothing
	 * there: `plain.status` tells a path that the app does not have (404)
	 * from a method that its path does not have (405, with `allow`), and
	 * `plain` can be returned as it is.
	 *
	 * ```ts
	 * onNoRoute: async (request, _platform, plain) => {
	 * 	const response = await fetch(request);
	 * 	return plain.status === 405 && response.status >= 400 ? plain : response;
	 * },
	 * ```
	 *
	 * It is not asked for what a route answers, whatever its status, nor
	 * for what the app's own `onNoRoute` answers. What it throws is a bare
	 * 500, and is reported.
	 */
	onNoRoute?: (
		request: Request,
		platform: Platform,
		plain: Response,
	) => Awaitable<Handed>;
}

/**
 * Turns a handler into a function of the Fetch API, which takes a `Request`
 * and answers with a `Response`:
 *
 * ```ts
 * const handle = createFetchHandler(app.createHandler());
 * const response = await handle(new Request("http://localhost/hello"));
 * ```
 *
 * It is for where such a function is what is asked for: a runtime that has
 * no adapter of its own, a route of another framework that hands its
 * requests on, and tests, which need no server this way. Node, Bun and Deno
 * have adapters that know more of their platform; use those to serve.
 *
 * The path and the query string are those of the request's URL, and the
 * host is the `Host` header, or the host of the URL for a request without
 * one, such as one that a test makes.
 *
 * The function takes a second argument: what a platform gives a handler
 * beside the request, such as the context of Netlify or of Vercel. It is
 * the `platform` of the request's `adapter`, and the option
 * `remoteAddress` is given it. When it has a `waitUntil`, that is where
 * the `waitUntil()` of the request goes.
 *
 * With the option `onNoRoute`, a request that no route takes is handed on
 * and not answered. The function can then return nothing, if that is what
 * the option returns, and its type says so.
 */
export function createFetchHandler<Platform = unknown>(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options?: FetchHandlerOptions<Platform>,
): (request: Request, platform?: Platform) => Response | Promise<Response>;
// With an `onNoRoute` that may return nothing.
export function createFetchHandler<Platform = unknown>(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: FetchHandlerOptions<Platform, Response | undefined | void>,
): (
	request: Request,
	platform?: Platform,
) => Response | undefined | Promise<Response | undefined>;
export function createFetchHandler<Platform = unknown>(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: FetchHandlerOptions<Platform, Response | undefined | void> = {},
): (
	request: Request,
	platform?: Platform,
) => Response | undefined | Promise<Response | undefined> {
	return fetchHandler(handler, options, undefined);
}

/**
 * `createFetchHandler()` of an entry: the one above for a runtime that is
 * not known, and the one of Bun, of Deno or of workerd where the package's
 * conditions say that it is one of them (`index-bun.ts`, `index-deno.ts`,
 * `index-workerd.ts`).
 *
 * @param ways What the runtime has of its own for a response.
 */
export function fetchHandler<Platform>(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: FetchHandlerOptions<Platform, Response | undefined | void>,
	ways: OwnWays | undefined,
): (
	request: Request,
	platform?: Platform,
) => Response | undefined | Promise<Response | undefined> {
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
		own: ways,
	};

	const scheme = options.scheme;
	const remoteAddress = options.remoteAddress as
		((request: Request, platform: unknown) => string | null) | undefined;
	// One that returns nothing returns `undefined`, whatever its type says.
	const onNoRoute = options.onNoRoute as
		| ((
				request: Request,
				platform: unknown,
				plain: Response,
		  ) => Awaitable<Response | undefined>)
		| undefined;

	// Behind a proxy the requests are of a class that says what the proxy
	// says. Which it is is settled here, once.
	const forwarding = createForwarding(options);
	const RequestClass = forwarding
		? behindProxy(GenericFetchRequest, forwarding)
		: GenericFetchRequest;

	// Filling a prepared context is the fastest way in.
	handler.prepare(["request"]);

	return (webRequest, platform) => {
		// Who made the URL is not known here. A `Request` that a program
		// makes has a URL that was parsed, and a runtime may have put the
		// `Host` header into it as it came: the reading of a raw URL is right
		// for both. A URL that is a path alone is what Bun gives for a request
		// without a usable `Host`.
		const url = webRequest.url;
		const target =
			url.charCodeAt(0) === 47 /* / */
				? targetOfCheckedUrl(url)
				: targetOfRawUrl(url, webRequest.headers.get("host"));
		if (!target) return new Response(null, { status: 400 });

		const method = webRequest.method;

		const ctx = handler.createContext();

		// The composer turns every error into a response. What can still throw
		// is making a `Response` of one: the platform checks the status and
		// the headers there.
		try {
			ctx.request = new RequestClass(
				webRequest,
				owner,
				scheme ?? (url.startsWith("https:") ? "https" : "http"),
				remoteAddress,
				platform,
				target.path,
				target.queryString,
			);
			const result = handler.run(ctx, own);

			// With somewhere else to send what no route took, the plain answer
			// is given to that and not sent: a Fetch `Response` is never one.
			return result instanceof Promise
				? result
						.then(
							(response) =>
								onNoRoute !== undefined &&
								(response as { noRoute?: boolean }).noRoute === true
									? handOn(
											response,
											method,
											(plain) => onNoRoute(webRequest, platform, plain),
											report,
											ctx,
											ways,
										)
									: toWebResponse(response, method, report, ctx, ways),
							(error: unknown) => fail(error, report, ctx),
						)
						.catch((error: unknown) => fail(error, report, ctx))
				: onNoRoute !== undefined &&
					  (result as { noRoute?: boolean }).noRoute === true
					? handOn(
							result,
							method,
							(plain) => onNoRoute(webRequest, platform, plain),
							report,
							ctx,
							ways,
						)
					: toWebResponse(result, method, report, ctx, ways);
		} catch (error) {
			return fail(error, report, ctx);
		}
	};
}

class GenericFetchRequest extends FetchRequest {
	#scheme: "http" | "https";
	#remoteAddress:
		((request: Request, platform: unknown) => string | null) | undefined;
	#platform: unknown;
	#adapter: FetchAdapter | undefined;

	constructor(
		request: Request,
		owner: RequestOwner,
		scheme: "http" | "https",
		remoteAddress:
			((request: Request, platform: unknown) => string | null) | undefined,
		platform: unknown,
		path: string,
		queryString: string,
	) {
		super(request, owner, path, queryString);
		this.#scheme = scheme;
		this.#remoteAddress = remoteAddress;
		this.#platform = platform;
	}

	// An accessor, as the address and the host are: behind a proxy a class
	// on top of this one says another.
	get scheme(): "http" | "https" {
		return this.#scheme;
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): FetchAdapter {
		return (this.#adapter ??= {
			name: "fetch",
			request: this.request,
			platform: this.#platform,
			runtime: this[OWN_WAYS]?.runtime,
		});
	}

	get remoteAddress(): string | null {
		const address = this.#remoteAddress?.(this.request, this.#platform);
		return address ? clientAddress(address) : null;
	}

	// A platform that waits for the work of a request says so for each
	// request, with what it gives beside it. Looked for when it is needed
	// and not before: most requests never ask.
	protected override keep(promise: Promise<unknown>): void {
		const platform = this.#platform as
			{ waitUntil?: (promise: Promise<unknown>) => void } | null | undefined;

		if (typeof platform?.waitUntil === "function") {
			platform.waitUntil(promise);
		} else {
			super.keep(promise);
		}
	}

	// A request that a program made, and not a server, has a URL and may
	// have no `Host` header: the host of the URL is then the one that was
	// asked for.
	override get rawHost(): string {
		return this.request.headers.get("host") ?? hostOfUrl(this.request.url);
	}
}
