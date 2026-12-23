import type { Awaitable, ResolvedRoute } from "../composer.ts";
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
 * Whether a request has a body to pass on. One is there when the request
 * says so. A request of HTTP/2 need not say: what may have one is read, and
 * ends at once when it has none.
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
 * send, `null` to take the header of the request out, `undefined` to leave
 * it as the request has it.
 */
export type ProxyHeaders = Record<string, string | null | undefined>;

/** The options of `proxy()`. */
export interface ProxyOptions<Ctx = BaseContext> {
	/**
	 * Whether the other server is asked for the path without the prefix
	 * that the proxy was put under: used under `/api`, it is asked for
	 * `/users` when the request is for `/api/users`. Defaults to `true`, as
	 * for `mount()`.
	 */
	stripPrefix?: boolean;
	/**
	 * Whether the other server is told who asked and for what, in
	 * `x-forwarded-for`, `x-forwarded-host` and `x-forwarded-proto`. They
	 * are what the request says of itself (`remoteAddress`, `rawHost`,
	 * `scheme`), so they are as much to be believed as this server is: what
	 * the client sent under those names, and as `forwarded`, is not passed
	 * on. Defaults to `true`.
	 *
	 * With `false` nothing is set, and what the client sent is passed on as
	 * any other header.
	 */
	forwarded?: boolean;
	/**
	 * Headers for the other server, which come over those of the request: a
	 * key that it wants, a `host` that is not its own. A string is sent in
	 * place of what the request has under that name, and `null` takes the
	 * header out. `undefined` says nothing: the request's own is passed on.
	 *
	 * A function is called for each request with the context, for what
	 * the request decides: `(ctx) => ({ "x-user": ctx.user?.id ?? null })`.
	 * Without the `?? null` there, a client that is no user would be passed
	 * on with the `x-user` that it sent itself.
	 */
	headers?:
		ProxyHeaders | ((ctx: Ctx & { route: ResolvedRoute }) => ProxyHeaders);
	/**
	 * How long the other server has to begin its answer, in milliseconds.
	 * After that the client is answered with a 504. A body that has begun
	 * may take as long as it likes. Without it nothing is waited out.
	 */
	timeout?: number;
	/**
	 * What asks the other server, in place of the means of the runtime:
	 * the `fetch` of a binding to another worker, one that names a backend,
	 * one of a test. It is given a URL and what `fetch` takes, with
	 * `redirect: "manual"`. Its answer is taken for one whose body was
	 * decoded, as `fetch` does it.
	 */
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
	/**
	 * Answers when the other server could not be asked or did not begin
	 * its answer, in place of the empty 502 or 504, with what a handler may
	 * answer with. The error is then not reported.
	 */
	onError?: (
		error: unknown,
		ctx: Ctx & { route: ResolvedRoute },
	) => Awaitable<Response | BartokResponse | TypedResponse>;
}

/** The headers that say something, with their names in lower case. */
function lowerCased(headers: ProxyHeaders): [string, string | null][] {
	const result: [string, string | null][] = [];
	for (const name in headers) {
		const value = headers[name];
		if (value !== undefined) result.push([name.toLowerCase(), value]);
	}
	return result;
}

/**
 * What asks another server through `node:http`: the entry for Node has
 * it, and gives it to the proxy that it makes.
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
 * `proxy()` of an entry. Which runtime this is, is said by the entry that
 * the package's conditions chose, and asked nowhere: `proxy.ts`,
 * `proxy-bun.ts`, `proxy-node.ts`.
 *
 * @param askNode What asks through `node:http`, in Node's entry. With it
 * a request is asked so unless the options have a `fetch`.
 * @param asSent Whether the runtime's `fetch` gives a body as it was
 * sent when it is told `decompress: false`, as Bun's does.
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
			`proxy() only supports http: and https: targets, and was given ${url.protocol}`,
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
