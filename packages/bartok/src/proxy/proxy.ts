import type { ClientRequest, IncomingMessage } from "node:http";
import type { Awaitable, ResolvedRoute } from "../composer.ts";
import { bartok } from "../http.ts";
import type { Mount } from "../mount.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import { isValidHost } from "../request-target.ts";
import { BartokResponse, type TypedResponse } from "../response.ts";

declare const Bun: object | undefined;
declare const Deno: object | undefined;

// Whether this is Node itself: the one runtime where `node:http` is the
// better way to ask another server. Bun and Deno have the module too, on
// top of what their `fetch` is made of, and workerd has it with a flag.
const NODE =
	typeof Bun === "undefined" &&
	typeof Deno === "undefined" &&
	typeof process !== "undefined" &&
	(process.versions as Partial<NodeJS.ProcessVersions> | undefined)?.node !==
		undefined &&
	(globalThis as { navigator?: { userAgent?: string } }).navigator
		?.userAgent !== "Cloudflare-Workers";

const BUN = typeof Bun !== "undefined";

// What is said to the next server on the way and to no other: a proxy
// takes these from what it passes on, with whatever `Connection` names.
// `host` is the other server's own, and `expect` is answered by this one.
const NOT_PASSED = new Set([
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
	 * key that it wants, a `host` that is not its own.
	 */
	headers?: Record<string, string>;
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

/**
 * A reverse proxy: gives an app that hands every request under the place
 * where it is used to another server, and answers with what that server
 * answers.
 *
 * ```ts
 * const app = bartok()
 * 	.get("/", () => text("Hello"))
 * 	// `/api/users?page=2` is asked of the other as `/v2/users?page=2`.
 * 	.use("/api", proxy("http://127.0.0.1:4000/v2"));
 * ```
 *
 * It is shaped as `mount()` is: an app with one route, for every method
 * and every path, so the hooks before the `use` apply to it and a more
 * exact route is asked first. `handler` of what it returns is the handler
 * for a route of an ordinary app.
 *
 * **What is passed on.** The method, the path that the request was routed
 * by (without the prefix, unless told) after the path of the target, the
 * query string, the body as it comes, and the headers, the cookies and
 * the `authorization` of the client among them. Not passed: what is said
 * to the next server alone (`connection` and what it names,
 * `transfer-encoding`, `upgrade` and the like) and `host`, which is the
 * target's. The other server is told of the client in `x-forwarded-*`,
 * unless `forwarded` is `false`.
 *
 * **What comes back** is the status, the headers but for those of the
 * same kind, and the body as it comes, every `set-cookie` by itself. A
 * redirect is passed to the client and not followed. Nothing in the
 * answer is rewritten: a `location` and the domain of a cookie are the
 * other server's.
 *
 * **A body that the other server compressed** goes to the client as it
 * is where the runtime allows: on Node, which is asked through
 * `node:http`, and on Bun. Elsewhere `fetch` decodes it, and the proxy
 * takes `content-encoding` and `content-length` from the answer, which
 * would be wrong for what is sent; there the other server is asked for
 * what the runtime can decode, whatever the client takes.
 *
 * **What goes wrong.** A server that cannot be reached or breaks before
 * it answers is a 502, one that does not begin in `timeout` a 504: both
 * empty and reported, unless `onError` answers. One that breaks in the
 * middle of its body breaks the client's.
 *
 * **Not done**: WebSockets, which are answered by the other server as
 * requests without an upgrade.
 *
 * @throws {TypeError} If the target is no URL of `http:` or `https:`, or
 * has a query, a fragment or a user.
 */
export function proxy<Ctx extends BaseContext = BaseContext>(
	target: string | URL,
	options: ProxyOptions<Ctx> = {},
): Mount<Ctx> {
	const url = new URL(target);
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new TypeError(
			`proxy() asks servers of http: and https:, and was given ${url.protocol}`,
		);
	}

	if (url.search || url.hash || url.username || url.password) {
		throw new TypeError(
			"The target of proxy() is an origin with a path at most: it has no query, no fragment and no user. What the other server wants in a header is in `headers`.",
		);
	}

	const stripPrefix = options.stripPrefix !== false;
	const forwarded = options.forwarded !== false;
	const timeout = options.timeout;
	const onError = options.onError;
	const ownFetch = options.fetch;
	const extra = Object.entries(options.headers ?? {}).map(
		([name, value]) => [name.toLowerCase(), value] as const,
	);

	// The path of the target, before the path of each request.
	const base = url.pathname.endsWith("/")
		? url.pathname.slice(0, -1)
		: url.pathname;
	const secure = url.protocol === "https:";
	const overNode = NODE && !ownFetch;
	// A body goes to the client as the other server encoded it.
	const raw = overNode || (BUN && !ownFetch);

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

		if (request.bodyUsed) {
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

		for (const [name, value] of extra) headers[name] = value;

		const late = new Error(
			`The server that proxy() asked did not begin its answer in ${String(timeout)} ms`,
		);

		try {
			return overNode
				? await askNode(request, secure, node, path, headers, timeout, late)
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

const tokens = (value: string): string[] =>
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
	if (method !== "GET" && method !== "HEAD") {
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

// --- With `node:http` ---

// Had when the first request is passed on, and from the process, not by
// an import: the compiler of a platform without these modules may look
// for every import that it reads, and fail (Fastly Compute's does).
let http: typeof import("node:http") | undefined;
let https: typeof import("node:https") | undefined;

async function askNode(
	request: BartokRequest,
	secure: boolean,
	target: { hostname: string; port: string | number },
	path: string,
	headers: Record<string, string>,
	timeout: number | undefined,
	late: Error,
): Promise<BartokResponse> {
	const lib = secure
		? (https ??= process.getBuiltinModule("node:https"))
		: (http ??= process.getBuiltinModule("node:http"));

	const method = request.method;
	const upstream = lib.request({
		hostname: target.hostname,
		port: target.port,
		method,
		path,
		headers,
		signal: request.abortSignal,
	});

	const answer = new Promise<IncomingMessage>((resolve, reject) => {
		upstream.once("response", resolve);
		// Not once: a connection that breaks after the answer began says so
		// here too, and an error that nobody listens for stops the process.
		upstream.on("error", reject);
	});

	let timer: ReturnType<typeof setTimeout> | undefined;
	if (timeout !== undefined) {
		timer = setTimeout(() => upstream.destroy(late), timeout);
	}

	// A body is there when the request says so. One of HTTP/2 need not say:
	// what may have one is read, and ends at once when it has none.
	const length = headers["content-length"];
	const has =
		length !== undefined
			? length !== "0"
			: request.headers.has("transfer-encoding") ||
				(method !== "GET" && method !== "HEAD");

	if (has) {
		pump(request.stream, upstream).catch((error: unknown) => {
			upstream.destroy(
				error instanceof Error ? error : new Error(String(error)),
			);
		});
	} else {
		upstream.end();
	}

	let response: IncomingMessage;
	try {
		response = await answer;
	} finally {
		clearTimeout(timer);
	}

	const passed: [string, string][] = [];
	const named = response.headers.connection;
	const listed = named === undefined ? undefined : tokens(named);
	const all = response.rawHeaders;
	for (let i = 0; i < all.length; i += 2) {
		const name = all[i]!.toLowerCase();
		if (NOT_PASSED.has(name) || listed?.includes(name)) continue;
		passed.push([name, all[i + 1]!]);
	}

	const status = response.statusCode!;
	let body: AsyncIterable<Uint8Array> | null = response;
	if (method === "HEAD" || status === 204 || status === 304) {
		// Nothing comes, and the connection is free when that was read.
		response.resume();
		body = null;
	}

	return new BartokResponse(body, { status, headers: passed });
}

// Writes the body of the request to the other server, no faster than it
// takes it.
async function pump(
	body: AsyncIterable<Uint8Array>,
	upstream: ClientRequest,
): Promise<void> {
	for await (const chunk of body) {
		if (upstream.destroyed) return;
		if (!upstream.write(chunk)) {
			await new Promise<void>((resolve) => {
				const done = () => {
					upstream.off("drain", done);
					upstream.off("close", done);
					resolve();
				};

				upstream.on("drain", done);
				upstream.on("close", done);
			});
		}
	}

	upstream.end();
}
