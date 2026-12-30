// What `localizedRoutes()` does with a request, for code that routes
// without the server: the router of a browser.
import { acceptLanguage } from "../accept.ts";
import { parseRequestTarget } from "../request-target.ts";
import { RouteMatcher } from "../route-matcher.ts";
import {
	fitting,
	hrefOf,
	isOnHost,
	queryFor,
	type Address,
	type Addresses,
} from "./addresses.ts";

/**
 * What `AddressMatcher.match()` returns for a path that a route responds
 * at, or that is redirected.
 */
export type AddressMatch =
	| {
			/** Index of the route among the patterns. */
			route: number;
			/**
			 * The route's parameters: those of the path, and those of the
			 * address.
			 */
			params: Readonly<Record<string, string>>;
	  }
	| {
			/** The address that the server redirects the path to. */
			redirect: string;
	  }
	| {
			/**
			 * The path is a negotiated address: the server redirects it to the
			 * address in the language that the client prefers, which only a
			 * request finds out.
			 */
			negotiated: true;
	  };

/** A matcher of routes at their addresses, from `addressMatcher()`. */
export interface AddressMatcher {
	/**
	 * Returns what a `GET` request for a path gets from an app with
	 * `localizedRoutes()`: the route that responds, with its parameters, the
	 * address that the path is redirected to, or that the path is a
	 * negotiated address that redirects. Returns `undefined` for a path that
	 * none of the routes responds at, and for a path that is no valid
	 * request path.
	 *
	 * @param path The path, without a query string.
	 * @param queryString The request's query string, with its `?`. A
	 * redirect then ends with the query string as the server writes it,
	 * which is the result of the address's `query.fromRoute()` where the
	 * address has one. Without it, a redirect has no query string.
	 */
	match(path: string, queryString?: string): AddressMatch | undefined;
}

// A pattern of the matcher: a route's address, or a route's own pattern
// with the addresses that guard it.
interface Entry {
	route: number;
	params?: Readonly<Record<string, string>> | undefined;
	guard?: readonly Address[];
	negotiated?: boolean;
	// For an address where the route responds in the client's language:
	// the parameters of each language, and those of the first one.
	offered?: Record<string, Params>;
	fallback?: Params;
}

type Params = Readonly<Record<string, string>>;

/**
 * Creates a matcher that finds the route for a path as the server does:
 * with the server's route matcher, the same addresses, and the rules of
 * `localizedRoutes()`. A browser's router uses it to find the page of a
 * link without a request.
 *
 * ```ts
 * const matcher = addressMatcher(site, ["/{lang}/about"], location.host);
 * matcher.match("/es/acerca-de"); // { route: 0, params: { lang: "es" } }
 * matcher.match("/es/about"); // { redirect: "/es/acerca-de" }
 * ```
 *
 * @param patterns The routes' own patterns. A match names a route by its
 * index.
 * @param host The host of the requests, as in `location.host`. An address
 * with another host does not match.
 * @param languages The languages that the client prefers, the first one
 * first, as in `navigator.languages`. At an address that is negotiated in
 * place, the match has the `params` of the route's address in the first
 * of them that the route has, as the server chooses by a request's
 * `Accept-Language` header. By default, none: the route's first language.
 */
export function addressMatcher(
	addresses: Addresses<any>,
	patterns: readonly string[],
	host: string,
	languages: readonly string[] = [],
): AddressMatcher {
	// The languages as a request's `Accept-Language` header has them: the
	// first one first.
	const preferred = languages
		.map((tag, index) => `${tag};q=${1 - index / (languages.length + 1)}`)
		.join();
	const matcher = new RouteMatcher<number>();
	const entries: Entry[] = [];
	const add = (pattern: string, entry: Entry) => {
		matcher.add("GET", pattern, entries.length);
		entries.push(entry);
	};

	// In the server's order: the routes, and then their aliases.
	const lists = patterns.map((pattern) => addresses.of(pattern));
	patterns.forEach((pattern, route) => {
		const list = lists[route]!;
		add(pattern, list.length === 0 ? { route } : { route, guard: list });
	});
	patterns.forEach((pattern, route) => {
		const hostsFirst = [...lists[route]!].sort(
			(a, b) => Number(b.host !== undefined) - Number(a.host !== undefined),
		);
		for (const address of hostsFirst) {
			if (address.pattern === pattern) continue;
			// The server's alias declines a request for another host.
			if (address.host !== undefined && !isOnHost(host, address.host)) {
				continue;
			}
			if (address.negotiated === "in-place") {
				// As the server offers them: the first address of each
				// language, and the first of all for a client that accepts
				// none.
				const offered: Record<string, Params> = {};
				let fallback: Params | undefined;
				for (const { negotiated, language, params = {} } of lists[route]!) {
					if (negotiated || language === undefined) continue;
					fallback ??= params;
					if (!Object.hasOwn(offered, language)) offered[language] = params;
				}
				if (fallback) add(address.pattern, { route, offered, fallback });
				continue;
			}
			add(
				address.pattern,
				address.negotiated
					? { route, negotiated: true }
					: { route, params: address.params },
			);
		}
	});

	return {
		match(raw, queryString = "") {
			// The server's spelling of the path, which the patterns have too.
			const path = parseRequestTarget(raw)?.path;
			if (path === undefined) return undefined;

			let declined: Set<number> | undefined;
			let found = matcher.find("GET", path);
			while (found.found) {
				const { route, params, guard, negotiated, offered, fallback } =
					entries[found.data]!;
				if (negotiated) return { negotiated: true };
				if (offered) {
					return {
						route,
						params: {
							...found.params,
							...(acceptLanguage(preferred, offered) ?? fallback),
						},
					};
				}
				if (!guard) {
					return {
						route,
						params: params ? { ...found.params, ...params } : found.params,
					};
				}

				// The route's own path, as the server's guard answers it.
				const address = fitting(guard, found.params);
				if (address) {
					if (
						address.pattern === patterns[route] &&
						(address.host === undefined || isOnHost(host, address.host))
					) {
						return { route, params: found.params };
					}

					const redirect = hrefOf(address, found.params, host);
					if (address.host !== undefined || !redirect.startsWith("//")) {
						return { redirect: redirect + queryFor(address, queryString) };
					}
				}

				declined = (declined ?? new Set()).add(found.data);
				found = matcher.findNext("GET", path, declined);
			}

			return undefined;
		},
	};
}
