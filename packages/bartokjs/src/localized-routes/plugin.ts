import { acceptLanguage } from "../accept.ts";
import { defineMeta, NO_MATCH, type ResolvedRoute } from "../composer.ts";
import { chain, type Chain } from "../http.ts";
import { queryParser, queryParserAfter } from "../query.ts";
import type { BaseContext } from "../request.ts";
import { BartokResponse } from "../response.ts";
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
export interface LocalizedRoutesOptions<Requires extends object = BaseContext> {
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
 * is for a client that accepts none.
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
 * @param options A chain for each address.
 * @throws {TypeError} When the handler is created, for a route with a
 * negotiated address and no address that has a `language`.
 */
export function localizedRoutes<Requires extends object = BaseContext>(
	addresses: Addresses<any>,
	options: LocalizedRoutesOptions<Requires> = {},
): Chain<{}, Omit<Requires, "params" | "route">> {
	// Written for a base context: the chains of `use` alone require more.
	const made = chain().onRoutesResolved(({ routes, add, alias, use }) => {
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
							negotiate(route.pattern, address, list),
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

	return made as Chain<{}, any>;
}

// What a request for a negotiated address gets: the way to the route's
// address in the client's language.
function negotiate(pattern: string, own: Address, list: readonly Address[]) {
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
			`The route ${pattern} has the negotiated address ${own.pattern}, and no address with a \`language\` to redirect to`,
		);
	}
	const fallback = first;

	return (ctx: InRoute) => {
		const { request } = ctx;
		if (own.host !== undefined && !isOnHost(request.rawHost, own.host)) {
			return NO_MATCH;
		}

		const address =
			acceptLanguage(request.headers.get("accept-language"), offered) ??
			fallback;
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

		// Not a typed response: the route's types do not say this.
		return new BartokResponse(null, {
			status: 308,
			headers: { location: location + queryFor(address, request.queryString) },
		});
	};
}
