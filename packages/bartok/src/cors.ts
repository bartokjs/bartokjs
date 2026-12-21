import {
	defineMeta,
	NO_MATCH,
	type Awaitable,
	type ResolvedRoute,
} from "./composer.ts";
import { chain } from "./http.ts";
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
	 * With `"*"` every response says so, whoever asked. With anything else
	 * a response says it to the origin that asked, and has `Vary: Origin`.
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
	 * An empty list allows none.
	 */
	allowHeaders?: readonly string[];

	/** The response headers that a script may read, besides the usual ones. */
	exposeHeaders?: readonly string[];

	/**
	 * For how many seconds the browser may keep the answer to a preflight:
	 * a whole number, and 0 for an answer that is not to be kept.
	 */
	maxAge?: number;

	/**
	 * Whether a preflight that asks for access to a private network
	 * (`Access-Control-Request-Private-Network: true`) gets it
	 * (`Access-Control-Allow-Private-Network`).
	 *
	 * @default false
	 */
	privateNetworkAccess?: boolean;

	/**
	 * For a route that is for every method (`all`): the methods that it is
	 * taken to answer. Without it a preflight for any method is allowed.
	 *
	 * A route for one method has that method, so this is for `corsOptions`
	 * on an `all` route and nowhere else: the handler is not made when a
	 * route for one method has it, also from `cors` or from a group.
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
	const maxAge = options.maxAge;
	if (maxAge !== undefined && !(Number.isInteger(maxAge) && maxAge >= 0)) {
		// A browser that cannot read the header keeps the answer for as long
		// as it does without one.
		throw new TypeError(
			`cors: maxAge has to be a whole number of seconds, 0 or more, not ${maxAge}`,
		);
	}

	let allow: Policy["allow"];
	if (typeof origin === "function") {
		allow = (requested, ctx) => {
			const may = origin(requested, ctx);
			// Whatever has a `then` is waited for, as in the run.
			return typeof (may as { then?: unknown }).then === "function"
				? Promise.resolve(may).then((may) => (may ? requested : undefined))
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
		// An empty list is not no list: it allows none.
		allowHeaders: options.allowHeaders?.join(", "),
		maxAge: options.maxAge === undefined ? undefined : String(options.maxAge),
	};
}

// A parameter of a pattern, with the `+` of one that takes the rest.
const PARAMETER = /\{(\+?)[^}]*\}/g;

// What `cors` and `corsOptions` have said for a route. `false` where a route
// has turned it off, nothing where `cors` is not used.
const policyOf = defineMeta<Policy | false>(undefined, "cors");

// What is known of each path: of the routes of one pattern, and of the
// patterns that differ from it by the names of their parameters alone,
// which take the same paths.
interface Path {
	// The pattern of the first of its routes.
	pattern: string;
	// What answers for a method, for the routes that are for one.
	methods: Map<string, Policy | false>;
	// Whether it has a route for every method, and what answers for such a
	// route when it does not say its methods.
	any: boolean;
	every: Policy | false;
	// Its own route for OPTIONS, if it is shared.
	options: ResolvedRoute | undefined;
	alone: boolean;
	// For each of its options, the methods that a preflight which it
	// answers is told.
	lists: Map<Policy, string[]>;
}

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
 * for `OPTIONS` is added for every path that has routes after this. A
 * preflight is answered by the options of the route that the request which
 * it asks about would go to, also where that is a route of another pattern
 * with the same path, and is told that method and the others of that
 * route's path whose options are the same. Where a path has a route that
 * answers
 * `OPTIONS` itself (one for `OPTIONS`, or one for every method), that
 * route still gets every `OPTIONS` request that is not a preflight.
 *
 * A request that no route answers gets the headers when `onNoRoute` is
 * given after this, and not otherwise.
 */
export function cors(options: CorsOptions = {}) {
	// For the error, now and not when the handler is made.
	prepare(options);

	return (
		chain()
			.meta(policyOf, () => prepare(options))
			.onRoutesResolved(({ routes, add, use, find }) => {
				// By pattern, as a route has it, and by pattern without the
				// names: `/notes/{id}` and `/notes/{note}` are one path.
				const paths = new Map<string, Path>();
				const shapes = new Map<string, Path>();
				for (const route of routes) {
					const policy = policyOf.get(route) ?? false;
					if (policy && policy.options.methods && route.method !== "") {
						// It would be left out without a word, and a preflight
						// for one of them refused.
						throw new TypeError(
							`cors: ${route.method} ${route.pattern} is given \`methods\`, which says what a route for every method answers. Give it to such a route alone: .all(pattern, corsOptions({ methods }), handler)`,
						);
					}
					let path = paths.get(route.pattern);
					if (!path) {
						const shape = route.pattern.replace(PARAMETER, "{$1}");
						path = shapes.get(shape);
						if (!path) {
							path = {
								pattern: route.pattern,
								methods: new Map(),
								any: false,
								every: false,
								options: undefined,
								alone: false,
								lists: new Map(),
							};
							shapes.set(shape, path);
						}
						paths.set(route.pattern, path);
					}

					if (route.method === "OPTIONS") {
						// Turned off for the route that answers them, preflights
						// are that route's own.
						if (policy) path.options ??= route;
						else path.alone = true;
					} else if (route.method !== "") {
						if (!path.methods.has(route.method)) {
							path.methods.set(route.method, policy);
						}
					} else {
						path.any = true;
						if (policy && policy.options.methods) {
							for (const method of policy.options.methods) {
								// A route for the method itself comes first.
								if (!path.methods.has(method)) path.methods.set(method, policy);
							}
						} else {
							path.every ||= policy;
						}
					}
				}

				for (const path of shapes.values()) {
					const { pattern, methods, every } = path;
					// A route for GET answers HEAD as well.
					const get = methods.get("GET");
					if (get !== undefined && !methods.has("HEAD")) {
						methods.set("HEAD", get);
					}
					const shared = [...methods].filter(([, policy]) => policy) as [
						string,
						Policy,
					][];
					if (path.alone || (shared.length === 0 && !every)) continue;

					// For each of the path's options, the methods that a
					// preflight which it answers is told: those that would be
					// answered the same. A browser keeps the answer for every
					// method that it lists, with the origin, the credentials and
					// the headers of this one answer.
					const lists = path.lists;
					for (const policy of [...shared.map(([, policy]) => policy), every]) {
						if (!policy || lists.has(policy)) continue;
						lists.set(
							policy,
							shared
								.filter(([, other]) => sameAnswer(policy, other))
								.map(([method]) => method),
						);
					}

					// A route for every method allows more than can be listed.
					const allow = path.any
						? undefined
						: [...methods.keys(), "OPTIONS"].join(", ");

					if (path.options) {
						// The path's own route answers what is not a preflight.
						use(
							path.options,
							chain().beforeHandler(
								preflight(paths, path, find, allow, () => undefined),
							),
						);
					} else if (path.any) {
						// So does its route for every method.
						add(
							"OPTIONS",
							pattern,
							preflight(paths, path, find, allow, () => NO_MATCH),
						);
					} else {
						// Nothing else answers: it is told the methods.
						add(
							"OPTIONS",
							pattern,
							preflight(paths, path, find, allow, () =>
								empty({ headers: { allow: allow! } }),
							),
						);
					}
				}
			})
			// After the route hook: the routes that it adds say everything
			// themselves.
			.afterSerialization((response, ctx) => {
				const policy = policyOf.get(ctx);
				if (!policy) return;

				// For every origin, the answer is the same for every request,
				// also for one that has no `Origin`: a cache may then give its
				// copy to whoever asks next.
				if (!policy.vary) return setHeaders(response, policy, "*");

				const origin = ctx.request.headers.get("origin");
				if (origin === null) return setHeaders(response, policy, undefined);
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
	return chain().meta(policyOf, (current) =>
		options === false
			? false
			: prepare({ ...(current ? current.options : undefined), ...options }),
	);
}

// Whether a preflight is answered the same by both: for the same origins,
// and with the same headers but for the methods.
function sameAnswer(a: Policy, b: Policy): boolean {
	if (a === b) return true;

	const one = a.options;
	const other = b.options;
	return (
		sameOrigins(one.origin ?? "*", other.origin ?? "*") &&
		!one.credentials === !other.credentials &&
		a.allowHeaders === b.allowHeaders &&
		a.maxAge === b.maxAge &&
		!one.privateNetworkAccess === !other.privateNetworkAccess
	);
}

function sameOrigins(
	a: NonNullable<CorsOptions["origin"]>,
	b: NonNullable<CorsOptions["origin"]>,
): boolean {
	// What two functions answer cannot be known.
	if (typeof a === "function" || typeof b === "function") return a === b;

	const one = new Set(typeof a === "string" ? [a] : a);
	const other = new Set(typeof b === "string" ? [b] : b);
	return one.size === other.size && [...one].every((o) => other.has(o));
}

// What answers an OPTIONS request to a path: a preflight for a method that
// is shared there, from an origin that may, gets what it asked for. Anything
// else gets `otherwise`.
//
// The route that answers a preflight is the one for its pattern, and the
// request that it is about may go to a route of another pattern that has
// the same path: with `POST /files/upload` and `GET /files{+rest}`, a
// `GET` of `/files/upload`. So the routes are asked where that request
// goes, and what is known of that path answers.
function preflight<T>(
	paths: Map<string, Path>,
	own: Path,
	find: (method: string, path: string) => ResolvedRoute | undefined,
	allow: string | undefined,
	otherwise: () => T,
) {
	return (ctx: BaseContext) => {
		const requested = ctx.request.headers;
		const origin = requested.get("origin");
		const method = requested.get("access-control-request-method");
		if (origin === null || method === null) return otherwise();
		const route = find(method, ctx.request.path);
		// Not there for a route from before `cors()`, which shares nothing.
		const path = route && paths.get(route.pattern);
		if (!path) return otherwise();
		const policy = path.methods.has(method)
			? path.methods.get(method)!
			: path.every;
		if (!policy) return otherwise();

		const answer = (allowed: string | undefined) => {
			if (allowed === undefined) return otherwise();

			const list = path.lists.get(policy) ?? [];
			const headers: Record<string, string> = {
				"access-control-allow-origin": allowed,
				"access-control-allow-methods": list.includes(method)
					? list.join(", ")
					: [...list, method].join(", "),
			};
			// The methods of the pattern that this route is for: not said
			// where another pattern answers, which has others.
			if (allow !== undefined && path === own) headers.allow = allow;
			if (policy.options.credentials) {
				headers["access-control-allow-credentials"] = "true";
			}
			const allowHeaders =
				policy.allowHeaders ?? requested.get("access-control-request-headers");
			if (allowHeaders) headers["access-control-allow-headers"] = allowHeaders;
			if (policy.maxAge !== undefined) {
				headers["access-control-max-age"] = policy.maxAge;
			}
			if (
				policy.options.privateNetworkAccess &&
				requested.get("access-control-request-private-network") === "true"
			) {
				headers["access-control-allow-private-network"] = "true";
			}
			return empty({ headers });
		};

		const allowed = policy.allow(origin, ctx);
		return allowed instanceof Promise ? allowed.then(answer) : answer(allowed);
	};
}

// A `Vary` that names `Origin` already, or everything.
const VARIES_BY_ORIGIN = /(?:^|,)\s*(?:origin|\*)\s*(?:,|$)/i;

// The headers of a response to a request that is not a preflight. A hook
// is given a response whose headers can be changed, also where a Fetch
// response came with headers that cannot.
function setHeaders(
	response: { headers: Headers },
	policy: Policy,
	allowed: string | undefined,
): void {
	const headers = response.headers;
	if (policy.vary) {
		// Once: a route may have said it for itself.
		const vary = headers.get("vary");
		if (vary === null || !VARIES_BY_ORIGIN.test(vary)) {
			headers.append("vary", "Origin");
		}
	}
	if (allowed === undefined) return;
	headers.set("access-control-allow-origin", allowed);
	if (policy.options.credentials) {
		headers.set("access-control-allow-credentials", "true");
	}
	if (policy.exposeHeaders !== undefined) {
		headers.set("access-control-expose-headers", policy.exposeHeaders);
	}
}
