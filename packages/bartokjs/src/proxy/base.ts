import {
	STRIPS_PREFIX,
	type Awaitable,
	type ResolvedRoute,
} from "../composer.ts";
import { bartok } from "../http.ts";
import type { Mount } from "../mount.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import { isValidHost } from "../request-target.ts";
import { BartokResponse, type TypedResponse } from "../response.ts";

// What is said to the next server on the way and to no other: a proxy
// takes these from what it passes on, with whatever `Connection` names.
// `host` is the other server's own, and `expect` is answered by this one.
export const NOT_PASSED = new Set([
	"connection",
	"expect",
	"host",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"proxy-connection",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
]);

/**
 * Returns whether a request has a body to forward, which is when its
 * headers declare one. An HTTP/2 request is not required to declare it, so
 * a request whose method can have a body is treated as having one, and
 * that body ends immediately when it is empty.
 */
export function hasBody(request: BartokRequest): boolean {
	const length = request.headers.get("content-length");
	return length !== null
		? length !== "0"
		: request.headers.has("transfer-encoding") ||
				(request.method !== "GET" && request.method !== "HEAD");
}

/**
 * Headers that a proxy sets for the other server, by name: a string to
 * send, `null` to remove the request's header, or `undefined` to keep the
 * request's value.
 */
export type ProxyHeaders = Record<string, string | null | undefined>;

/** Options of `proxy()`. */
export interface ProxyOptions<Ctx = BaseContext> {
	/**
	 * Removes the proxy's prefix from the path that the other server
	 * receives. Under `/api`, a request for `/api/users` is forwarded as
	 * `/users`. Defaults to `true`, as for `mount()`.
	 */
	stripPrefix?: boolean;
	/**
	 * Sends the client's address, the host, and the scheme to the other
	 * server, in `x-forwarded-for`, `x-forwarded-host`, and
	 * `x-forwarded-proto`. Their values are the request's own
	 * `remoteAddress`, `rawHost`, and `scheme`, so the other server can
	 * trust them as far as it trusts this server. The headers that the
	 * client sent under those names, and its `forwarded` header, are not
	 * forwarded. Defaults to `true`.
	 *
	 * With `false`, none of the headers is set, and the client's headers of
	 * those names are forwarded like any other header.
	 */
	forwarded?: boolean;
	/**
	 * Headers for the other server, which override the request's headers,
	 * such as a key that the other server requires, or a `host` other than
	 * the target's. A string replaces the request's value, and `null`
	 * removes the header. With `undefined`, the request's own value is
	 * forwarded.
	 *
	 * A function is called for each request with the context, for headers
	 * that depend on the request:
	 * `(ctx) => ({ "x-user": ctx.user?.id ?? null })`. Without the `?? null`
	 * there, a request without a user would be forwarded with the `x-user`
	 * header that the client sent itself.
	 */
	headers?:
		| ProxyHeaders
		| ((ctx: Ctx & { route: ResolvedRoute }) => ProxyHeaders);
	/**
	 * Milliseconds that the other server has to start its response. After
	 * that, the client gets a 504. A body that has started can take as long
	 * as it needs. Without this option, there is no time limit.
	 */
	timeout?: number;
	/**
	 * Sends the request to the other server, instead of the runtime's own
	 * way: the `fetch` of a binding to another worker, a `fetch` that names
	 * a backend, or a test's `fetch`. It receives a URL and the options of
	 * `fetch`, with `redirect: "manual"`. Its response is treated as one
	 * whose body was decoded, as `fetch` does.
	 */
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
	/**
	 * Responds instead of the empty 502 or 504, when the request to the
	 * other server failed or its response did not start in time. Can return
	 * any response that a handler can return. The error is then not
	 * reported.
	 */
	onError?: (
		error: unknown,
		ctx: Ctx & { route: ResolvedRoute },
	) => Awaitable<Response | BartokResponse | TypedResponse>;
}

/** Returns the headers that are not `undefined`, with lowercase names. */
function lowerCased(headers: ProxyHeaders): [string, string | null][] {
	const result: [string, string | null][] = [];
	for (const name in headers) {
		const value = headers[name];
		if (value !== undefined) result.push([name.toLowerCase(), value]);
	}
	return result;
}

/**
 * Function that sends a request to another server through `node:http`.
 * Node's entry defines it, and passes it to the proxy that it creates.
 */
export type AskNode = (
	request: BartokRequest,
	secure: boolean,
	target: { hostname: string; port: string | number },
	path: string,
	headers: Record<string, string>,
	timeout: number | undefined,
	late: Error,
) => Promise<BartokResponse>;

/**
 * Creates the `proxy()` of an entry (`proxy.ts`, `proxy-bun.ts`,
 * `proxy-node.ts`). The package's export conditions choose the entry, and
 * so the runtime. Nothing checks the runtime at run time.
 *
 * @param askNode Function that sends a request through `node:http`, in
 * Node's entry. With it, requests go through `node:http` unless the
 * options have a `fetch`.
 * @param asSent Whether the runtime's `fetch` returns a body as it was
 * sent when it is given `decompress: false`, as Bun's does.
 */
export function makeProxy<Ctx extends BaseContext = BaseContext>(
	target: string | URL,
	options: ProxyOptions<Ctx>,
	askNode: AskNode | undefined,
	asSent: boolean,
): Mount<Ctx> {
	const url = new URL(target);
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new TypeError(
			`proxy() only supports http: and https: targets, not ${url.protocol}`,
		);
	}

	if (url.search || url.hash || url.username || url.password) {
		throw new TypeError(
			"The target of proxy() must be an origin, optionally with a path: no query string, fragment, or credentials. Use `headers` for what the target server needs in a header.",
		);
	}

	const stripPrefix = options.stripPrefix !== false;
	const forwarded = options.forwarded !== false;
	const timeout = options.timeout;
	const onError = options.onError;
	const ownFetch = options.fetch;
	const given = options.headers;
	const perRequest = typeof given === "function" ? given : undefined;
	const extra = typeof given === "function" ? [] : lowerCased(given ?? {});

	// The path of the target, before the path of each request.
	const base = url.pathname.endsWith("/")
		? url.pathname.slice(0, -1)
		: url.pathname;
	const secure = url.protocol === "https:";
	const overNode = ownFetch ? undefined : askNode;
	// A body goes to the client as the other server encoded it.
	const raw = overNode !== undefined || (asSent && !ownFetch);

	const node = {
		// Node wants an address of IPv6 without its brackets.
		hostname: url.hostname.replace(/^\[|\]$/g, ""),
		port: url.port || (secure ? 443 : 80),
	};

	const handler = async (
		ctx: Ctx & { route: ResolvedRoute },
	): Promise<Response | BartokResponse | TypedResponse> => {
		const request = ctx.request;
		if (!isValidHost(request.rawHost)) {
			return new BartokResponse(null, { status: 400 });
		}

		// What was read of a request that has no body is nothing: a parser
		// reads whatever there is.
		if (request.bodyUsed && hasBody(request)) {
			throw new TypeError(
				"proxy() cannot pass the body of this request on, because it was read already. A body can be read once. Use the proxy, or the route of its handler, before any body parser.",
			);
		}

		let path = request.path;
		if (stripPrefix) {
			const prefix = ctx.route.prefix;
			if (prefix !== "/") path = path.slice(prefix.length) || "/";
		}

		path = base + path + request.queryString;

		const headers: Record<string, string> = {};
		const named = request.headers.get("connection");
		const listed = named === null ? undefined : tokens(named);
		request.headers.forEach((value, name) => {
			// A name with a colon is of HTTP/2 itself.
			if (name.charCodeAt(0) === 58 || NOT_PASSED.has(name)) return;
			if (listed?.includes(name)) return;
			headers[name] = value;
		});

		if (forwarded) {
			delete headers.forwarded;
			if (request.remoteAddress === null) delete headers["x-forwarded-for"];
			else headers["x-forwarded-for"] = request.remoteAddress;
			headers["x-forwarded-host"] = request.rawHost;
			headers["x-forwarded-proto"] = request.scheme;
		}

		if (!raw) {
			// `fetch` asks for what it can decode when nothing is said.
			delete headers["accept-encoding"];
		} else if (!overNode && headers["accept-encoding"] === undefined) {
			// Bun's asks for all that it can when nothing is said, and the
			// client that said nothing takes none of it.
			headers["accept-encoding"] = "identity";
		}

		for (const [name, value] of perRequest
			? lowerCased(perRequest(ctx))
			: extra) {
			if (value === null) delete headers[name];
			else headers[name] = value;
		}

		const late = new Error(
			`The target server of proxy() did not start its response within ${String(timeout)} ms`,
		);

		try {
			return overNode
				? await overNode(request, secure, node, path, headers, timeout, late)
				: await askFetch(
						request,
						ownFetch ?? fetch,
						url.origin + path,
						headers,
						timeout,
						late,
						raw,
					);
		} catch (error) {
			if (onError) return onError(error, ctx);
			// Nobody is there to be answered: nothing to say of it either.
			if (!request.aborted) request.reportError(error);
			return new BartokResponse(null, { status: error === late ? 504 : 502 });
		}
	};

	// For an alias of a route with this handler.
	(handler as { [STRIPS_PREFIX]?: boolean })[STRIPS_PREFIX] = stripPrefix;

	// As in `mount()`: the types of a route are worked out from a context
	// that is known.
	const app = (bartok as any)().all("{+rest}", handler);

	return Object.assign(app, { handler, answers: () => handler });
}

export const tokens = (value: string): string[] =>
	value
		.toLowerCase()
		.split(",")
		.map((token) => token.trim());

// --- With `fetch` ---

async function askFetch(
	request: BartokRequest,
	ask: (url: string, init: RequestInit) => Promise<Response>,
	url: string,
	headers: Record<string, string>,
	timeout: number | undefined,
	late: Error,
	raw: boolean,
): Promise<BartokResponse> {
	const method = request.method;
	const init: RequestInit & { duplex?: "half"; decompress?: boolean } = {
		method,
		headers,
		redirect: "manual",
		signal: request.abortSignal,
	};

	// Bun's own, for a body as it was sent.
	if (raw) init.decompress = false;

	// `fetch` takes no body with these two.
	if (method !== "GET" && method !== "HEAD" && hasBody(request)) {
		const body = request.toWebRequest().body;
		if (body) {
			init.body = body;
			init.duplex = "half";
		}
	}

	let timer: ReturnType<typeof setTimeout> | undefined;
	let tooLate: Promise<never> | undefined;
	if (timeout !== undefined) {
		// The time is kept by this promise, and the signal ends what was
		// asked where it can: a platform may have no `AbortController`
		// (Fastly Compute), and its `fetch` does not listen to one that a
		// polyfill made.
		const controller =
			typeof AbortController === "undefined"
				? undefined
				: new AbortController();
		tooLate = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				controller?.abort(late);
				reject(late);
			}, timeout);
		});
		if (controller) {
			const client = request.abortSignal;
			init.signal = client
				? AbortSignal.any([client, controller.signal])
				: controller.signal;
		}
	}

	let response: Response;
	try {
		response = await (tooLate
			? Promise.race([ask(url, init), tooLate])
			: ask(url, init));
	} catch (error) {
		// Not every `fetch` rejects with the reason that it was given.
		const signal = init.signal;
		throw signal?.aborted && signal.reason === late ? late : error;
	} finally {
		clearTimeout(timer);
	}

	const passed: [string, string][] = [];
	const named = response.headers.get("connection");
	const listed = named === null ? undefined : tokens(named);
	// What `fetch` decoded still says how it was encoded, and how long.
	const decoded = !raw && response.headers.has("content-encoding");
	response.headers.forEach((value, name) => {
		if (name === "set-cookie" || NOT_PASSED.has(name)) return;
		if (listed?.includes(name)) return;
		if (decoded && (name === "content-encoding" || name === "content-length")) {
			return;
		}

		passed.push([name, value]);
	});

	// Each by itself: read as one header, they are joined by commas, which
	// the dates in them have too.
	for (const cookie of response.headers.getSetCookie()) {
		passed.push(["set-cookie", cookie]);
	}

	return new BartokResponse(response.body as AsyncIterable<Uint8Array> | null, {
		status: response.status,
		headers: passed,
	});
}
