import type { Awaitable } from "../composer.ts";
import {
	HANDLER,
	OWN_WAYS,
	type Adapter,
	type BartokRequest,
	type BaseContext,
	type RequestOwner,
} from "../request.ts";
import {
	UPGRADE,
	type SerializedResponse,
	type UpgradeBody,
} from "../response.ts";
import { FetchRequest, hostOfUrl, targetOfRawUrl } from "./fetch-request.ts";
import { fail, handOn, toWebResponse } from "./fetch-response.ts";

// How many requests may be inside one another. A handler that sends a
// request to itself would never end otherwise.
const DEEPEST = 10;

// How many redirects `selfFetch` follows, as a browser's `fetch` does.
const MOST_REDIRECTS = 20;

/**
 * Sends a request into the app that is handling the current request, and
 * returns the response:
 *
 * ```ts
 * .get("/report", async (ctx) => {
 * 	const response = await dispatch(ctx, new Request("http://localhost/api/numbers"));
 * 	return html(render(await response.json()));
 * })
 * ```
 *
 * Nothing goes over the network. The new request has its own context, and
 * every hook of the app runs for it as for a request that a client sent.
 * The response is the one that the app would send to a client, such as a
 * 404 for a path that the app does not have. The request is created from
 * the `Request` alone. It has the headers and the body of the `Request`,
 * and nothing of the current request. `selfFetch()` copies the user's
 * cookies. The host is the `Host` header, or the host of the URL.
 *
 * The platform features come from the current request: its `adapter`, the
 * client's address, `waitUntil()`, `reportError()`, and the
 * `closingSignal`. The new request is aborted when its own signal or the
 * current request's signal is aborted. `parentOf()` distinguishes such a
 * request from a request that a client sent.
 *
 * Nested requests are limited to a depth of ten. `dispatch()` throws at
 * that depth.
 */
export function dispatch(
	ctx: BaseContext,
	request: Request,
): Response | Promise<Response> {
	return send(ctx.request, request, undefined);
}

/**
 * Returns the request that a request was sent from with `dispatch()` or
 * `selfFetch()`, or `undefined` for a request that a client sent.
 */
export function parentOf(request: BartokRequest): BartokRequest | undefined {
	return request instanceof SubRequest ? request.parent : undefined;
}

/** Options of {@link selfFetch}. */
export interface SelfFetchOptions {
	/**
	 * Handles a request that no route of the app matches, in place of the
	 * app's plain 404 or 405. Receives the request and the plain response,
	 * and returns the response. Use it for an app whose platform serves
	 * files that the app does not know about:
	 *
	 * ```ts
	 * selfFetch(ctx, { onNoRoute: (request) => fetch(request) })
	 * ```
	 */
	onNoRoute?: (request: Request, plain: Response) => Awaitable<Response>;
}

/**
 * Returns a `fetch` function that sends requests to the app itself,
 * without the network, on behalf of the user whose request is being
 * handled:
 *
 * ```ts
 * .get("/dashboard", async (ctx) => {
 * 	const fetch = selfFetch(ctx);
 * 	const me = await fetch("/api/me").then((response) => response.json());
 * 	// ...
 * })
 * ```
 *
 * Takes the same arguments as `fetch`. A URL without an origin belongs to
 * this app, as in a browser on one of the app's pages. A request to the
 * origin of the request that is being handled is sent into the app with
 * `dispatch()`. A request to any other origin goes to the real `fetch`
 * unchanged.
 *
 * As from a browser, a request into the app has the `Cookie` and
 * `Authorization` headers of the request that is being handled, unless it
 * has its own or sets `credentials: "omit"`. It also has the
 * `Accept-Language` header. A redirect is followed as `fetch` follows one,
 * into the app or over the network depending on where it leads, unless
 * `redirect` is set otherwise.
 *
 * Two things differ from a `fetch` over the network. The response has no
 * `url`, and its `redirected` is never `true`. The app's response is not
 * filtered as a server's response is, so a `Set-Cookie` header can be
 * read.
 *
 * The typed client accepts it as its `fetch`.
 */
export function selfFetch(
	ctx: BaseContext,
	options: SelfFetchOptions = {},
): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
	const parent = ctx.request;
	const onNoRoute = options.onNoRoute;

	// The address that the client asked for: what an address without an
	// origin is read against, and whose origin is the app's. `null` when the
	// request's host is none.
	let base: URL | null | undefined;

	return async (input, init) => {
		if (base === undefined) {
			base = parent.toURL();
			if (base && parent.originalPath !== parent.path) {
				base.pathname = parent.originalPath;
			}
		}

		let url =
			input instanceof Request
				? input.url
				: new URL(input, base ?? undefined).href;
		if (!base || !url.startsWith(base.origin + "/")) {
			return fetch(input instanceof Request ? input : url, init);
		}

		let request = new Request(input instanceof Request ? input : url, init);
		// Asked of what was given: not every platform keeps it on a `Request`.
		const credentials = init?.credentials ?? request.credentials;
		const mode = init?.redirect ?? request.redirect;
		lend(parent, request, credentials);

		// What the request is made of, to make the next of when it is
		// redirected: each is what the one before it became.
		let given = input instanceof Request ? input : undefined;
		let made = init;

		for (let followed = 0; ; followed++) {
			const response = await send(parent, request, onNoRoute);

			const status = response.status;
			const location =
				mode !== "manual" &&
				(status === 301 ||
					status === 302 ||
					status === 303 ||
					status === 307 ||
					status === 308)
					? response.headers.get("location")
					: null;
			if (location === null) return response;

			if (mode === "error") {
				throw new TypeError(
					`${request.method} ${url} was redirected, and the request's redirect mode is "error"`,
				);
			}
			if (followed === MOST_REDIRECTS) {
				throw new TypeError(`${url} was redirected too many times`);
			}

			// As `fetch` does it: a 303 is asked with a GET, and so is what
			// was posted and answered with a 301 or a 302. Everything else
			// is sent again as it was, which a body that is a stream cannot
			// be.
			const method = request.method;
			const again =
				status === 303
					? method !== "GET" && method !== "HEAD"
					: (status === 301 || status === 302) && method === "POST";
			const next: RequestInit = { ...made, redirect: mode };
			next.headers ??= given?.headers;
			if (again) {
				next.method = "GET";
				delete next.body;
				const headers = new Headers(next.headers);
				headers.delete("content-type");
				headers.delete("content-length");
				next.headers = headers;
			} else {
				const body = made?.body;
				if (
					body instanceof ReadableStream ||
					(body == null && given !== undefined && given.body !== null)
				) {
					throw new TypeError(
						`${method} ${url} was redirected with a ${status}, and its body cannot be sent again`,
					);
				}
				next.method ??= given?.method;
			}

			response.body?.cancel().catch(() => {});

			url = new URL(location, url).href;
			if (!url.startsWith(base.origin + "/")) return fetch(url, next);

			request = new Request(url, next);
			lend(parent, request, credentials);
			given = undefined;
			made = next;
		}
	};
}

// What a browser would send with a request to the origin of the page that
// asks: the reader's cookies and credentials, and the language.
function lend(
	parent: BartokRequest,
	request: Request,
	credentials: RequestInit["credentials"],
): void {
	const from = parent.headers;
	const headers = request.headers;

	if (credentials !== "omit") {
		const cookie = from.get("cookie");
		if (cookie !== null && !headers.has("cookie")) {
			headers.set("cookie", cookie);
		}

		const authorization = from.get("authorization");
		if (authorization !== null && !headers.has("authorization")) {
			headers.set("authorization", authorization);
		}
	}

	const language = from.get("accept-language");
	if (language !== null && !headers.has("accept-language")) {
		headers.set("accept-language", language);
	}
}

function send(
	parent: BartokRequest,
	webRequest: Request,
	onNoRoute:
		| ((request: Request, plain: Response) => Awaitable<Response>)
		| undefined,
): Response | Promise<Response> {
	const handler = (parent as { [HANDLER]?: RequestOwner["handler"] })[HANDLER];
	if (!handler) {
		throw new TypeError(
			"This request's adapter did not record the app's handler, so a request cannot be sent into the app from it",
		);
	}

	// The answer is made as the adapter of the request makes its own: one
	// of Node's has no such ways, and neither has a worker's.
	const own = (parent as { [OWN_WAYS]?: RequestOwner["own"] })[OWN_WAYS];

	const depth = parent instanceof SubRequest ? parent.depth + 1 : 1;
	if (depth > DEEPEST) {
		throw new Error(
			`Requests that are sent into the app are nested more than ${DEEPEST} deep: ${webRequest.method} ${webRequest.url}`,
		);
	}

	const target = targetOfRawUrl(webRequest.url, webRequest.headers.get("host"));
	if (!target) return new Response(null, { status: 400 });

	const method = webRequest.method;
	const ctx = handler.createContext();
	ctx.request = new SubRequest(
		webRequest,
		target.path,
		target.queryString,
		parent,
		depth,
	);

	const answer = (
		response: SerializedResponse,
	): Response | Promise<Response> => {
		// A connection cannot be taken over by a request that has none: the
		// one there is belongs to the request that a client sent.
		const body = response.body as Partial<UpgradeBody> | string | null;
		if (body !== null && typeof body === "object" && body[UPGRADE]) {
			return new Response(null, { status: 501 });
		}

		const made =
			onNoRoute !== undefined &&
			(response as { noRoute?: boolean }).noRoute === true
				? handOn(
						response,
						method,
						(plain) => onNoRoute(webRequest, plain),
						report,
						ctx,
						own,
					)
				: toWebResponse(response, method, report, ctx, own);

		// A server leaves the body of an answer to a HEAD out. Nothing does
		// here, and a `fetch` never has one.
		return method !== "HEAD"
			? made
			: made instanceof Promise
				? made.then(bodiless)
				: bodiless(made);
	};

	// The composer turns every error into a response. What can still throw
	// is making a `Response` of one.
	try {
		const result = handler.run(ctx, report);

		return result instanceof Promise
			? result
					.then(answer, (error: unknown) => fail(error, report, ctx))
					.catch((error: unknown) => fail(error, report, ctx))
			: answer(result);
	} catch (error) {
		return fail(error, report, ctx);
	}
}

function bodiless(response: Response): Response {
	return response.body === null
		? response
		: new Response(null, {
				status: response.status,
				statusText: response.statusText,
				headers: response.headers,
			});
}

// Where the errors of a request go that nothing handled: to where the
// request that it was sent from reports its own.
function report(error: unknown, ctx: BaseContext): void {
	ctx.request.reportError(error);
}

// Never asked: the request below gives its work and its errors to the
// request that it was sent from.
const NO_OWNER: RequestOwner = {
	waitUntil() {},
	reportError() {},
};

/** A request that was sent into the app from another request. */
class SubRequest extends FetchRequest {
	readonly parent: BartokRequest;
	readonly depth: number;

	#signal: AbortSignal | undefined;

	constructor(
		request: Request,
		path: string,
		queryString: string,
		parent: BartokRequest,
		depth: number,
	) {
		super(request, NO_OWNER, path, queryString);
		this.parent = parent;
		this.depth = depth;
	}

	// The platform's own things are those of the request that a client
	// sent: the bindings of a worker, for one.
	get adapter(): Adapter {
		return this.parent.adapter;
	}

	get scheme(): "http" | "https" {
		return this.request.url.startsWith("https:") ? "https" : "http";
	}

	get remoteAddress(): string | null {
		return this.parent.remoteAddress;
	}

	override get rawHost(): string {
		return this.request.headers.get("host") ?? hostOfUrl(this.request.url);
	}

	override get aborted(): boolean {
		return super.aborted || this.parent.aborted;
	}

	// Made when it is first asked for: most requests never look.
	override get abortSignal(): AbortSignal | undefined {
		if (this.#signal) return this.#signal;

		const own = super.abortSignal;
		const outer = this.parent.abortSignal;
		return (this.#signal =
			own && outer && typeof AbortSignal.any === "function"
				? AbortSignal.any([own, outer])
				: (own ?? outer));
	}

	// The signal that was handed out here is the request's own, the
	// parent's, or one of both, with the reason of whichever aborted.
	override get "~abortReason"(): unknown {
		return this.#signal?.reason ?? super["~abortReason"];
	}

	protected override keep(promise: Promise<unknown>): void {
		this.parent.waitUntil(promise);
	}

	override reportError(error: unknown): void {
		this.parent.reportError(error);
	}

	override get closingSignal(): AbortSignal | undefined {
		return this.parent.closingSignal;
	}

	override get [HANDLER](): RequestOwner["handler"] {
		return (this.parent as { [HANDLER]?: RequestOwner["handler"] })[HANDLER];
	}

	override get [OWN_WAYS](): RequestOwner["own"] {
		return (this.parent as { [OWN_WAYS]?: RequestOwner["own"] })[OWN_WAYS];
	}
}
