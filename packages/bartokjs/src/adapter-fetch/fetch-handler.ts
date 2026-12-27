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

/** The `adapter` of a request of the Fetch adapter. */
export interface FetchAdapter {
	readonly name: "fetch";
	/**
	 * Request that the function received. Reading its body takes the body
	 * away from Bartok.
	 */
	readonly request: Request;
	/**
	 * Second argument that the function received with the request,
	 * unchanged: the platform's context on a platform that has one, or
	 * `undefined`.
	 */
	readonly platform: unknown;
	/**
	 * Runtime that the package's export conditions selected when
	 * `bartokjs/fetch` was resolved (`bun`, `deno`, `workerd`), or
	 * `undefined` for any other runtime. Nothing is detected at run time.
	 * For code that has a separate implementation for each runtime, such as
	 * WebSockets.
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
 * Options of {@link createFetchHandler}. `Handed` is the return type of
 * `onNoRoute`: `Response` by default, or a wider type such as
 * `FetchHandlerOptions<Context, Response | undefined>`.
 */
export interface FetchHandlerOptions<
	Platform = unknown,
	Handed extends Response | undefined | void = Response,
> extends ForwardingOptions {
	/**
	 * Scheme of every request. By default, the scheme is the scheme of the
	 * request's URL.
	 *
	 * Set it when the URL does not show how the client connected: behind a
	 * proxy that terminates TLS, and on a runtime that builds the URL from
	 * what the client sent, as Deno does (Deno's own adapter handles this).
	 * `origin` also sets the scheme, and takes precedence. So does a trusted
	 * proxy (`proxy`), for a request that came through it.
	 */
	scheme?: "http" | "https";
	/**
	 * Returns the client's address for a request, from the `Request` or the
	 * second argument, when one of them has it. Without this option, the
	 * address is `null`.
	 *
	 * With `proxy`, this function returns the address of the peer that
	 * connected, and the request has the address that the proxies report.
	 * Trusted proxies that are given as a list of addresses require this
	 * function, to check the peer that connected. A number of proxies does
	 * not.
	 */
	remoteAddress?: (request: Request, platform: Platform) => string | null;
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
	/**
	 * Receives each promise that is passed to a request's `waitUntil()`, so
	 * that the program that runs the function can wait for them, or pass
	 * them to a platform that does. The promises never reject. Without this
	 * option, nothing keeps track of them.
	 *
	 * Not called when the function's second argument has a `waitUntil`
	 * method. The request's `waitUntil()` calls that method instead.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * Signal that requests have as their `closingSignal`, aborted when the
	 * server starts to close.
	 */
	closingSignal?: AbortSignal;
	/**
	 * Passes on a request that no route handles, in place of the plain 404,
	 * 405, or 400 that the app sends by default. Receives the original
	 * request, the function's second argument, and the plain response. The
	 * request's body is unread, unless one of the app's hooks read it. The
	 * function returns what this option returns:
	 *
	 * - a `Response`, such as the response of a fetch to an origin, or a
	 *   platform's response for "continue" (`next()` of `@vercel/functions`);
	 * - nothing, on a platform that treats that as "continue", as Netlify
	 *   and Vercel do for code that runs in front of a site.
	 *
	 * The plain response is for an `onNoRoute` that requests another source
	 * and finds nothing there. `plain.status` distinguishes a path that the
	 * app does not have (404) from a method that the path does not have
	 * (405, with `allow`), and `plain` can be returned unchanged.
	 *
	 * ```ts
	 * onNoRoute: async (request, _platform, plain) => {
	 * 	const response = await fetch(request);
	 * 	return plain.status === 405 && response.status >= 400 ? plain : response;
	 * },
	 * ```
	 *
	 * Not called for a route's response, whatever its status, or for the
	 * response of the app's own `onNoRoute`. An error that it throws is
	 * reported, and the client gets a bare 500.
	 */
	onNoRoute?: (
		request: Request,
		platform: Platform,
		plain: Response,
	) => Awaitable<Handed>;
}

/**
 * Creates a Fetch API function from a handler, which takes a `Request` and
 * returns a `Response`:
 *
 * ```ts
 * const handle = createFetchHandler(app.createHandler());
 * const response = await handle(new Request("http://localhost/hello"));
 * ```
 *
 * Use it where such a function is expected: on a runtime that has no
 * adapter of its own, in a route of another framework that passes its
 * requests on, and in tests, which need no server this way. To serve on
 * Node, Bun, and Deno, use their own adapters, which support more of their
 * platforms.
 *
 * The path and the query string come from the request's URL. The host is
 * the `Host` header, or the host of the URL for a request without that
 * header, such as a request that a test creates.
 *
 * The function takes a second argument: the value that a platform passes
 * to a handler with the request, such as Netlify's or Vercel's context. It
 * is the `platform` of the request's `adapter`, and is passed to the
 * `remoteAddress` option. If it has a `waitUntil` method, the request's
 * `waitUntil()` calls that method.
 *
 * With the `onNoRoute` option, a request that no route handles is passed
 * on. The function can then return nothing, if the option returns
 * nothing, and its type reflects that.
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
 * Implements the `createFetchHandler()` of each entry: the one above for an
 * unknown runtime, and the ones for Bun, Deno, and workerd, where the
 * package's export conditions select them (`index-bun.ts`, `index-deno.ts`,
 * `index-workerd.ts`).
 *
 * @param ways The runtime's own ways of sending a response.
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
		| ((request: Request, platform: unknown) => string | null)
		| undefined;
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
		| ((request: Request, platform: unknown) => string | null)
		| undefined;
	#platform: unknown;
	#adapter: FetchAdapter | undefined;

	constructor(
		request: Request,
		owner: RequestOwner,
		scheme: "http" | "https",
		remoteAddress:
			| ((request: Request, platform: unknown) => string | null)
			| undefined,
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
			| { waitUntil?: (promise: Promise<unknown>) => void }
			| null
			| undefined;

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
