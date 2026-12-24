import { defineMeta, NO_MATCH } from "../composer.ts";
import { chain } from "../http.ts";
import type { BaseContext } from "../request.ts";
import { BartokResponse } from "../response.ts";
import {
	fitting,
	hrefOf,
	isOnHost,
	type Address,
	type Addresses,
} from "./addresses.ts";

// The addresses that a route was given its aliases from, so that a second
// `localizedRoutes()` around the first leaves the route alone.
const localizedBy = defineMeta<Addresses<any>>();

type InRoute = BaseContext & { params: Readonly<Record<string, string>> };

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
 * An address with a `host` only matches requests for that host
 * (`ctx.request.rawHost`), and is tried before an address without a host
 * that has the same pattern. A route without addresses is not changed, and
 * neither is a route that a `localizedRoutes()` after this one has given
 * its addresses.
 *
 * @param addresses The app's addresses, from `addresses()`.
 */
export function localizedRoutes(addresses: Addresses<any>) {
	return chain().onRoutesResolved(({ routes, alias, use }) => {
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
				alias(route, address.pattern, {
					...(address.params && { params: address.params }),
					...(host !== undefined && {
						use: chain().beforeHandler((ctx) =>
							isOnHost(ctx.request.rawHost, host) ? undefined : NO_MATCH,
						),
					}),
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

		const location = hrefOf(address, params);
		// With a host of its own it starts so on purpose. Without one, it
		// would be the address of another host: an open redirect.
		if (address.host === undefined && location.startsWith("//")) {
			return NO_MATCH;
		}

		// Not a typed response: the route's types do not say this.
		return new BartokResponse(null, {
			status: 308,
			headers: { location: location + request.queryString },
		});
	};
}
