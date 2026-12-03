import { defineMeta, type Awaitable } from "./composer.ts";
import { compose } from "./http.ts";
import type { BaseContext } from "./request.ts";
import { empty } from "./response.ts";

/** What other origins may do with a route. */
export interface CorsOptions {
	/**
	 * The origins that may read the responses: `"*"` for every origin, one
	 * origin, a list of them, or a function that says whether an origin may.
	 * An origin is written as the browser sends it: `https://example.com`,
	 * without a slash at its end.
	 *
	 * @default "*"
	 */
	origin?:
		| string
		| readonly string[]
		| ((origin: string, ctx: BaseContext) => Awaitable<boolean>);

	/**
	 * Whether a request may come with what the browser keeps for the server
	 * (cookies, HTTP authentication), and a response to such a request be
	 * read. The origins have to be named then: the browser does not accept
	 * `"*"` with it.
	 *
	 * @default false
	 */
	credentials?: boolean;

	/**
	 * The request headers that a preflight allows, besides the ones that
	 * are always allowed. Without it, the ones that the preflight asks for.
	 */
	allowHeaders?: readonly string[];

	/** The response headers that a script may read, besides the usual ones. */
	exposeHeaders?: readonly string[];

	/** For how many seconds the browser may keep the answer to a preflight. */
	maxAge?: number;

	/**
	 * Whether a preflight that asks for access to a private network gets it
	 * (`Access-Control-Allow-Private-Network`).
	 *
	 * @default false
	 */
	privateNetworkAccess?: boolean;

	/**
	 * For a route that is for every method (`any`): the methods that it is
	 * taken to answer. With it the route gets an answer to preflights like
	 * other routes. Without it the route is left to answer them itself.
	 */
	methods?: readonly string[];
}

// The options of a route, prepared: what does not depend on the request is
// worked out once.
interface Policy {
	options: CorsOptions;
	// What `Access-Control-Allow-Origin` is to be for an origin, if it may.
	allow: (origin: string, ctx: BaseContext) => Awaitable<string | undefined>;
	// Whether the answer depends on the origin of the request.
	vary: boolean;
	exposeHeaders: string | undefined;
	allowHeaders: string | undefined;
	maxAge: string | undefined;
}

function prepare(options: CorsOptions): Policy {
	const origin = options.origin ?? "*";
	if (options.credentials && origin === "*") {
		throw new TypeError(
			'cors: with credentials the origins have to be named, "*" is not accepted by browsers',
		);
	}

	let allow: Policy["allow"];
	if (typeof origin === "function") {
		allow = (requested, ctx) => {
			const may = origin(requested, ctx);
			return may instanceof Promise
				? may.then((may) => (may ? requested : undefined))
				: may
					? requested
					: undefined;
		};
	} else if (origin === "*") {
		allow = () => "*";
	} else {
		const origins = new Set(typeof origin === "string" ? [origin] : origin);
		allow = (requested) => (origins.has(requested) ? requested : undefined);
	}

	return {
		options,
		allow,
		vary: origin !== "*",
		exposeHeaders: options.exposeHeaders?.join(", ") || undefined,
		allowHeaders: options.allowHeaders?.join(", ") || undefined,
		maxAge: options.maxAge === undefined ? undefined : String(options.maxAge),
	};
}

// What `cors` and `corsOptions` have said for a route. `false` where a route
// has turned it off, nothing where `cors` is not used.
const policyOf = defineMeta<Policy | false>("cors");

/**
 * Lets scripts of other origins use the routes that come after it
 * (cross-origin resource sharing).
 *
 * ```ts
 * const app = bartok()
 * 	.use(cors({ origin: "https://app.example.com", credentials: true }))
 * 	.get("/notes", listNotes)
 * 	.post("/notes", corsOptions({ maxAge: 600 }), addNote)
 * 	.get("/internal", corsOptions(false), internal);
 * ```
 *
 * A response to a request from an origin that may read it gets the headers
 * that say so. What is said for all routes here, a route can change for
 * itself with `corsOptions`.
 *
 * Preflights are answered for each path with what its routes allow: a route
 * for `OPTIONS` is added for every path that has routes after this, with
 * the methods that the path has. It is not added for a path that has a
 * route for `OPTIONS` already, or a route for every method that does not
 * say its methods (see `methods`): those answer for themselves.
 *
 * A request that no route answers gets the headers when `onNoRoute` is
 * given after this, and not otherwise.
 */
export function cors(options: CorsOptions = {}) {
	// For the error, now and not when the handler is made.
	prepare(options);

	return (
		compose()
			.meta(policyOf, () => prepare(options))
			.onRoutesResolved(({ routes, add }) => {
				// For each path, what answers to its methods. Nothing for a path
				// that is left alone.
				const paths = new Map<
					string,
					Map<string, Policy | false> | undefined
				>();
				for (const route of routes) {
					const policy = policyOf.get(route) ?? false;
					if (!paths.has(route.pattern)) paths.set(route.pattern, new Map());
					const methods = paths.get(route.pattern);
					if (!methods) continue;

					if (route.method === "OPTIONS") {
						paths.set(route.pattern, undefined);
					} else if (route.method !== "") {
						methods.set(route.method, policy);
					} else if (policy && policy.options.methods) {
						for (const method of policy.options.methods) {
							// A route for the method itself comes first.
							if (!methods.has(method)) methods.set(method, policy);
						}
					} else {
						paths.set(route.pattern, undefined);
					}
				}

				for (const [pattern, methods] of paths) {
					if (!methods) continue;
					// A route for GET answers HEAD as well.
					const get = methods.get("GET");
					if (get !== undefined && !methods.has("HEAD")) {
						methods.set("HEAD", get);
					}

					const shared = [...methods]
						.filter(([, policy]) => policy)
						.map(([method]) => method);
					if (shared.length === 0) continue;
					const allowMethods = shared.join(", ");
					const allow = [...methods.keys(), "OPTIONS"].join(", ");

					add("OPTIONS", pattern, (ctx) => {
						const requested = ctx.request.headers;
						const origin = requested.get("origin");
						const method = requested.get("access-control-request-method");
						const policy = method !== null && methods.get(method);
						// Not a preflight, or for what is not shared: it is told
						// the methods and nothing else.
						if (origin === null || !policy)
							return empty({ headers: { allow } });

						const answer = (allowed: string | undefined) => {
							if (allowed === undefined) return empty({ headers: { allow } });

							const headers: Record<string, string> = {
								allow,
								"access-control-allow-origin": allowed,
								"access-control-allow-methods": allowMethods,
							};
							if (policy.options.credentials) {
								headers["access-control-allow-credentials"] = "true";
							}
							const allowHeaders =
								policy.allowHeaders ??
								requested.get("access-control-request-headers");
							if (allowHeaders) {
								headers["access-control-allow-headers"] = allowHeaders;
							}
							if (policy.maxAge !== undefined) {
								headers["access-control-max-age"] = policy.maxAge;
							}
							if (
								policy.options.privateNetworkAccess &&
								requested.get("access-control-request-private-network")
							) {
								headers["access-control-allow-private-network"] = "true";
							}
							return empty({ headers });
						};

						const allowed = policy.allow(origin, ctx);
						return allowed instanceof Promise
							? allowed.then(answer)
							: answer(allowed);
					});
				}
			})
			// After the route hook: the routes that it adds say everything
			// themselves.
			.afterSerialization((response, ctx) => {
				const policy = policyOf.get(ctx);
				if (!policy) return;

				const origin = ctx.request.headers.get("origin");
				if (origin === null) {
					return policy.vary
						? setHeaders(response, policy, undefined)
						: undefined;
				}
				const allowed = policy.allow(origin, ctx);
				return allowed instanceof Promise
					? allowed.then((allowed) => setHeaders(response, policy, allowed))
					: setHeaders(response, policy, allowed);
			})
	);
}

/**
 * Changes for one route what `cors` has said for all, or with `false` turns
 * it off for the route:
 *
 * ```ts
 * app.get("/feed", corsOptions({ origin: "*", credentials: false }), feed);
 * ```
 *
 * What is not given stays as it was. It can also be used in a group or an
 * app, for the routes that come after it.
 */
export function corsOptions(options: CorsOptions | false) {
	return compose().meta(policyOf, (current) =>
		options === false
			? false
			: prepare({ ...(current ? current.options : undefined), ...options }),
	);
}

// The headers of a response to a request that is not a preflight.
function setHeaders<R extends { headers: Headers }>(
	response: R,
	policy: Policy,
	allowed: string | undefined,
): R | Response | undefined {
	const set = (headers: Headers) => {
		if (policy.vary) headers.append("vary", "Origin");
		if (allowed === undefined) return;
		headers.set("access-control-allow-origin", allowed);
		if (policy.options.credentials) {
			headers.set("access-control-allow-credentials", "true");
		}
		if (policy.exposeHeaders !== undefined) {
			headers.set("access-control-expose-headers", policy.exposeHeaders);
		}
	};

	if (!policy.vary && allowed === undefined) return;

	try {
		set(response.headers);
		return undefined;
	} catch (error) {
		// The headers of some Fetch responses cannot be changed (a redirect,
		// what `fetch()` gave): the first change throws. A copy's can.
		if (!(response instanceof Response)) throw error;
	}

	const copy = new Response(response.body, response);
	set(copy.headers);
	return copy;
}
