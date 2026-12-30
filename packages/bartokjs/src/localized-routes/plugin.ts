import { acceptLanguage } from "../accept.ts";
import {
	defineMeta,
	NO_MATCH,
	type Awaitable,
	type ResolvedRoute,
} from "../composer.ts";
import { chain, plugin, type Chain, type Plugin } from "../http.ts";
import { queryParser, queryParserAfter } from "../query.ts";
import type { BaseContext } from "../request.ts";
import { BartokResponse } from "../response.ts";
import { vary } from "../vary.ts";
import {
	fitting,
	hrefOf,
	isOnHost,
	queryFor,
	type Address,
	type Addresses,
} from "./addresses.ts";

// The addresses that a route was given its aliases from, so that a second
// `localizedRoutes()` around the first leaves the route alone.
const localizedBy = defineMeta<Addresses<any>>();

type InRoute = BaseContext & { params: Readonly<Record<string, string>> };

/** Options of `localizedRoutes()`. */
export interface LocalizedRoutesOptions<
	Requires extends object = BaseContext,
	LanguageRequires extends object = BaseContext,
> {
	/**
	 * Returns the chain for one address of a route, or `undefined` for an
	 * address without one. Called once for each alias, when the handler is
	 * created. The chain's hooks run for requests at that address only, and
	 * the meta that it sets replaces the route's own.
	 *
	 * ```ts
	 * localizedRoutes(site, {
	 * 	use: (address) =>
	 * 		address.host === "partners.example.com" ? partnersOnly : undefined,
	 * });
	 * ```
	 *
	 * Not called for a negotiated address, or for an address with the
	 * route's own pattern. `localizedRoutes()` requires what the chains
	 * require of the request context, except `params` and `route`, which
	 * every route has.
	 */
	use?: (
		address: Address,
		route: ResolvedRoute,
	) => Chain<any, Requires, any> | undefined;
	/**
	 * Chooses the language for a request for a negotiated address, such as
	 * the language that the visitor chose earlier. Called before the
	 * request's `Accept-Language` header is read, with the languages of the
	 * route's addresses. When it returns one of them, the request is
	 * redirected to the address in that language, or the route responds in
	 * that language where the address is negotiated in place. When it
	 * returns `undefined`, `null`, or any other value, the header decides.
	 *
	 * ```ts
	 * localizedRoutes(site, {
	 * 	language: (ctx: BaseContext & { cookie: Cookie }) =>
	 * 		ctx.cookie.get("lang"),
	 * });
	 * ```
	 *
	 * `localizedRoutes()` requires what the function requires of the request
	 * context.
	 */
	language?: (
		ctx: LanguageRequires,
		languages: readonly string[],
	) => Awaitable<string | null | undefined>;
}

/**
 * Makes the routes after it available at their public addresses, such as a
 * path for each language. Each address is an alias of its route: a request
 * for it runs the route's hooks and handler, with the address's `params`
 * among `ctx.params`.
 *
 * ```ts
 * const app = bartok()
 * 	.use(localizedRoutes(site))
 * 	.get("/{lang}/products/{id}", (ctx) => text(ctx.params.lang));
 * // GET /es/productos/5 responds with "es".
 * ```
 *
 * A route with addresses does not respond at its own path. A `GET` or a
 * `HEAD` request for that path is redirected to the address for its
 * parameters, with a 308 and its query string. A request with parameters
 * that no address has, or with another method, is declined with `NO_MATCH`.
 * An address with the route's own pattern is the exception: the route
 * responds there itself, for the address's `params`.
 *
 * A negotiated address is a route of its own, for `GET`: it redirects to
 * the route's address in the language that the client prefers, with a 302,
 * the query string, and `vary: accept-language`. The languages are those
 * of the route's addresses that have a `language`, and the first of them
 * is for a client that accepts none. The `language` option chooses before
 * the request's `Accept-Language` header does. At an address that is
 * negotiated in place (`negotiated: "in-place"`), the route responds
 * itself, with the `params` of its address in that language and
 * `vary: accept-language`.
 *
 * An address with a `query` has its own form of a query string. Its
 * `toRoute()` is called before the route's query parser, and its
 * `fromRoute()` for the query string of a request that is redirected to
 * the address.
 *
 * An address with a `host` only matches requests for that host
 * (`ctx.request.rawHost`), and is tried before an address without a host
 * that has the same pattern. A route without addresses is not changed, and
 * neither is a route that a `localizedRoutes()` after this one has given
 * its addresses.
 *
 * @param addresses The app's addresses, from `addresses()`.
 * @param options A chain for each address, and a function that chooses the
 * language of a negotiated address.
 * @throws {TypeError} When the handler is created, for a route with a
 * negotiated address and no address that has a `language`.
 */
export function localizedRoutes<
	Requires extends object = BaseContext,
	LanguageRequires extends object = BaseContext,
>(
	addresses: Addresses<any>,
	options: LocalizedRoutesOptions<Requires, LanguageRequires> = {},
): Plugin<{}, Omit<Requires & LanguageRequires, "params" | "route">> {
	// Written for a base context: the chains of `use` and the function of
	// `language` alone require more.
	const made = plugin().onRoutesResolved(({ routes, add, alias, use }) => {
		// Two routes can have one pattern, with a method each.
		const redirecting = new Set<string>();

		for (const route of routes) {
			if (localizedBy.get(route) !== undefined) continue;

			const list = addresses.of(route.pattern);
			if (list.length === 0) continue;

			// An address with a host first: where one without a host has the
			// same pattern, a request on that host is for the first, and any
			// other goes on to the second.
			const hostsFirst = [...list].sort(
				(a, b) => Number(b.host !== undefined) - Number(a.host !== undefined),
			);
			for (const address of hostsFirst) {
				// The route itself answers there, past its guard.
				if (address.pattern === route.pattern) continue;

				const { host } = address;
				if (address.negotiated === "in-place") {
					alias(route, address.pattern, {
						use: inPlace(
							route.pattern,
							address,
							list,
							options.language as Choose | undefined,
						),
					});
					continue;
				}
				if (address.negotiated) {
					const key = `${host?.toLowerCase() ?? ""} ${address.pattern}`;
					if (
						(route.method === "GET" || route.method === "") &&
						!redirecting.has(key)
					) {
						redirecting.add(key);
						add(
							"GET",
							address.pattern,
							negotiate(
								route.pattern,
								address,
								list,
								options.language as Choose | undefined,
							),
						);
					}
					continue;
				}

				// What the alias has of its own: its host, its way of writing
				// a query string before the route's parser, and then the
				// app's chain, whose meta is the last word.
				const toRoute = address.query?.toRoute;
				const guarded =
					host === undefined
						? undefined
						: chain().beforeHandler((ctx) =>
								isOnHost(ctx.request.rawHost, host) ? undefined : NO_MATCH,
							);
				const parsing =
					toRoute && queryParser(queryParserAfter(route, toRoute));
				const parts: (Chain<any, any, any> | undefined)[] = [
					guarded,
					parsing,
					options.use?.(address, route),
				];
				let own: Chain<any, any, any> | undefined;
				for (const part of parts) {
					if (part) own = own ? own.use(part) : part;
				}
				alias(route, address.pattern, {
					...(address.params && { params: address.params }),
					...(own && { use: own }),
				});
			}

			use(
				route,
				chain<InRoute>()
					.meta(localizedBy, addresses)
					.beforeHandler(guard(route.pattern, list)),
			);
		}
	});

	return made as Plugin<{}, any>;
}

type Choose = (
	ctx: InRoute,
	languages: readonly string[],
) => Awaitable<string | null | undefined>;

// The addresses that a negotiated address chooses among: the route's
// first address in each language.
function offeredBy(pattern: string, own: Address, list: readonly Address[]) {
	const offered: Record<string, Address> = {};
	let first: Address | undefined;
	for (const address of list) {
		const { language } = address;
		if (address.negotiated || language === undefined) continue;
		first ??= address;
		if (!Object.hasOwn(offered, language)) offered[language] = address;
	}
	if (!first) {
		throw new TypeError(
			`The route ${pattern} has the negotiated address ${own.pattern}, and no address with a \`language\` ${own.negotiated === "in-place" ? "to respond in" : "to redirect to"}`,
		);
	}
	const fallback = first;
	const languages: readonly string[] = Object.freeze(Object.keys(offered));

	return {
		languages,
		// The address in the language that the app chose, or in the one
		// that the client prefers, or the first one.
		pick: (ctx: InRoute, chosen?: unknown): Address =>
			(typeof chosen === "string" && Object.hasOwn(offered, chosen)
				? offered[chosen]
				: undefined) ??
			acceptLanguage(ctx.request.headers.get("accept-language"), offered) ??
			fallback,
		declined: (ctx: InRoute) =>
			own.host !== undefined && !isOnHost(ctx.request.rawHost, own.host),
	};
}

// What a request for a negotiated address gets: the way to the route's
// address in the client's language.
function negotiate(
	pattern: string,
	own: Address,
	list: readonly Address[],
	choose: Choose | undefined,
): (ctx: InRoute) => Awaitable<typeof NO_MATCH | BartokResponse<302>> {
	const { languages, pick, declined } = offeredBy(pattern, own, list);

	const redirect = (ctx: InRoute, chosen?: unknown) => {
		const { request } = ctx;
		const address = pick(ctx, chosen);
		const location = hrefOf(
			address,
			{ ...ctx.params, ...address.params },
			request.rawHost,
		);
		// As in the guard: no way to another host that was not meant.
		if (address.host === undefined && location.startsWith("//")) {
			return NO_MATCH;
		}

		return new BartokResponse(null, {
			status: 302,
			headers: {
				location: location + queryFor(address, request.queryString),
				vary: "accept-language",
			},
		});
	};

	// Without the app's function no request waits for anything.
	return choose
		? async (ctx: InRoute) =>
				declined(ctx) ? NO_MATCH : redirect(ctx, await choose(ctx, languages))
		: (ctx: InRoute) => (declined(ctx) ? NO_MATCH : redirect(ctx));
}

// The chain of the alias at a negotiated address where the route itself
// responds: the route's parameters are those of its address in the
// client's language, and the response says what it depends on.
function inPlace(
	pattern: string,
	own: Address,
	list: readonly Address[],
	choose: Choose | undefined,
): Chain<any, any, any> {
	const { languages, pick, declined } = offeredBy(pattern, own, list);
	type Params = Readonly<Record<string, string>>;
	const params = (ctx: InRoute, chosen?: unknown): Params => ({
		...ctx.params,
		...pick(ctx, chosen).params,
	});
	// Without the app's function no request waits for anything.
	const resolver: (ctx: InRoute) => Awaitable<typeof NO_MATCH | Params> = choose
		? async (ctx) =>
				declined(ctx) ? NO_MATCH : params(ctx, await choose(ctx, languages))
		: (ctx) => (declined(ctx) ? NO_MATCH : params(ctx));

	return chain<InRoute>()
		.derive("params", resolver)
		.afterSerialization((response) => vary(response, "accept-language"));
}

// What a request for a route's own path gets: the route, where an address
// has its pattern, or the way to the address for its parameters.
function guard(pattern: string, list: readonly Address[]) {
	return (ctx: InRoute) => {
		const { request, params } = ctx;
		// A request that the app itself rewrote to this path was not asked
		// for here by anybody.
		if (request.path !== request.originalPath) return;

		const address = fitting(list, params);
		if (!address) return NO_MATCH;

		if (
			address.pattern === pattern &&
			(address.host === undefined || isOnHost(request.rawHost, address.host))
		) {
			return;
		}

		const { method } = request;
		if (method !== "GET" && method !== "HEAD") return NO_MATCH;

		const location = hrefOf(address, params, request.rawHost);
		// With a host of its own it starts so on purpose. Without one, it
		// would be the address of another host: an open redirect.
		if (address.host === undefined && location.startsWith("//")) {
			return NO_MATCH;
		}
		// The address is this very path, where a path has no translation:
		// the request was there already, and a chain of the address
		// declined it. A redirect would bring it back here without end.
		if (location === request.path) return NO_MATCH;

		// Not a typed response: the route's types do not say this.
		return new BartokResponse(null, {
			status: 308,
			headers: { location: location + queryFor(address, request.queryString) },
		});
	};
}
