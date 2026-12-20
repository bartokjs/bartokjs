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
 * Sends a request into the app that is handling this one, and gives its
 * response:
 *
 * ```ts
 * .get("/report", async (ctx) => {
 * 	const response = await dispatch(ctx, new Request("http://localhost/api/numbers"));
 * 	return html(render(await response.json()));
 * })
 * ```
 *
 * Nothing goes over the network. The request is a request of its own, with
 * a context of its own: every hook of the app runs for it as for one that a
 * client sent, and what the app would answer a client is what comes back, a
 * 404 for a path that it does not have. It is made of the `Request` alone,
 * so it has the headers and the body that the `Request` has and nothing of
 * the request that it is sent from: `selfFetch()` is what copies the
 * reader's cookies. Its host is its `Host` header, or the host of its URL.
 *
 * What the platform knows comes from the request that it is sent from: its
 * `adapter`, the address of the client, `waitUntil()`, `reportError()` and
 * the signal for a server that closes. It is aborted when its own signal
 * is, or that of the request that it is sent from. `parentOf()` tells such
 * a request from one that a client sent.
 *
 * A request inside a request inside a request, and so on, is refused at ten
 * deep: `dispatch` throws there.
 */
export function dispatch(
	ctx: BaseContext,
	request: Request,
): Response | Promise<Response> {
	return send(ctx.request, request, undefined);
}

/**
 * The request that a request was sent from with `dispatch()` or
 * `selfFetch()`, and `undefined` for one that a client sent.
 */
export function parentOf(request: BartokRequest): BartokRequest | undefined {
	return request instanceof SubRequest ? request.parent : undefined;
}

/** What {@link selfFetch} can be told. */
export interface SelfFetchOptions {
	/**
	 * Where a request goes that no route of the app takes, in place of the
	 * plain 404 or 405 of the app. It is given the request and that plain
	 * answer, and what it returns is the response. For an app whose
	 * platform serves files that the app does not know of:
	 *
	 * ```ts
	 * selfFetch(ctx, { onNoRoute: (request) => fetch(request) })
	 * ```
	 */
	onNoRoute?: (request: Request, plain: Response) => Awaitable<Response>;
}

/**
 * A `fetch` for the server that asks the app itself without the network,
 * on behalf of the reader whose request is being handled:
 *
 * ```ts
 * .get("/dashboard", async (ctx) => {
 * 	const fetch = selfFetch(ctx);
 * 	const me = await fetch("/api/me").then((response) => response.json());
 * 	// ...
 * })
 * ```
 *
 * It takes what `fetch` takes. An address without an origin is one of this
 * app, as it is in a browser on one of its pages. A request to the origin
 * of the request that is being handled is sent into the app with
 * `dispatch()`; one to anywhere else goes to the real `fetch` as it is.
 *
 * As a browser would send them, a request into the app has the `Cookie` and
 * the `Authorization` of the request that is being handled, unless it has
 * its own or says `credentials: "omit"`, and its `Accept-Language`. A
 * redirect is followed as `fetch` follows one, into the app or over the
 * network by where it leads, unless `redirect` says otherwise.
 *
 * Two things differ from a `fetch` over the network: the response has no
 * `url` and is never `redirected`, and what the app answers is not checked
 * as a server's response is (a `Set-Cookie` can be read).
 *
 * The typed client takes it as its `fetch`.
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
					`${request.method} ${url} was redirected, and the request says that it must not be`,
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
		((request: Request, plain: Response) => Awaitable<Response>) | undefined,
): Response | Promise<Response> {
	const handler = (parent as { [HANDLER]?: RequestOwner["handler"] })[HANDLER];
	if (!handler) {
		throw new TypeError(
			"The adapter of this request does not say which handler it was given to, so no request can be sent into the app from it",
		);
	}

	// The answer is made as the adapter of the request makes its own: one
	// of Node's has no such ways, and neither has a worker's.
	const own = (parent as { [OWN_WAYS]?: RequestOwner["own"] })[OWN_WAYS];

	const depth = parent instanceof SubRequest ? parent.depth + 1 : 1;
	if (depth > DEEPEST) {
		throw new Error(
			`A request was sent into the app from a request that was sent into the app, ${DEEPEST} deep: ${webRequest.method} ${webRequest.url}`,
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
