// The addresses of routes, without anything of a server: a browser imports
// this file too, for its links.
import type { PathParams } from "../route-pattern.ts";

/** A public address of a route. */
export interface Address {
	/**
	 * Pattern of the address's path. Its parameters are parameters of the
	 * route's own pattern.
	 */
	pattern: string;
	/**
	 * Values of the route's parameters that the address stands for, such as
	 * `{ lang: "es" }`. A request for the address has them, and a link for
	 * these values goes to the address.
	 */
	params?: Readonly<Record<string, string>>;
	/**
	 * The host that the address is on, such as `"example.es"`. Without a
	 * port, it matches every port. Without this property, the address is on
	 * every host.
	 */
	host?: string;
}

/**
 * Function that returns the public addresses of a route, from the route's
 * pattern. Returns `undefined` or an empty array for a route that has only
 * its own pattern as its address.
 */
export type AddressesOf = (pattern: string) => readonly Address[] | undefined;

/** An address of a page among those of `alternates()`. */
export interface Alternate {
	/** The parameter values that the address stands for. */
	params: Readonly<Record<string, string>>;
	/** The address, as `href()` returns it. */
	href: string;
}

type HrefArgs<Pattern extends string> = string extends Pattern
	? [params?: Readonly<Record<string, string>>]
	: [keyof PathParams<Pattern>] extends [never]
		? [params?: Readonly<Record<string, string>>]
		: [params: PathParams<Pattern>];

/** The addresses of an app's routes, as `addresses()` returns them. */
export interface Addresses<Patterns extends string = string> {
	/**
	 * Returns the addresses of the route with this pattern, or an empty
	 * array for a route that has only its own pattern as its address.
	 */
	of(pattern: string): readonly Address[];
	/**
	 * Returns the address of a route for the given parameters: the first of
	 * the route's addresses whose `params` are among them. An address with a
	 * `host` starts with `//` and the host. A route without addresses has its
	 * own pattern as its address.
	 *
	 * ```ts
	 * site.href("/{lang}/products/{id}", { lang: "es", id: "5" });
	 * // "/es/productos/5"
	 * ```
	 *
	 * @throws {TypeError} When no address has these parameters, when a
	 * parameter is missing, and when the path would have a `.` or `..`
	 * segment.
	 */
	href<const Pattern extends Patterns>(
		pattern: Pattern,
		...args: HrefArgs<NoInfer<Pattern>>
	): string;
	/**
	 * Returns every address of a route, for the links between the versions
	 * of a page: a language switcher, or `<link rel="alternate" hreflang>`.
	 * Each address has its own `params`, and takes the other parameters from
	 * the ones that are given. A route without addresses has none.
	 *
	 * ```ts
	 * site.alternates("/{lang}/products/{id}", { id: "5" });
	 * // [{ params: { lang: "en" }, href: "/products/5" },
	 * //  { params: { lang: "es" }, href: "/es/productos/5" }]
	 * ```
	 */
	alternates<const Pattern extends Patterns>(
		pattern: Pattern,
		params?: Partial<PathParams<NoInfer<Pattern>>>,
	): Alternate[];
}

/**
 * Creates the addresses of an app's routes from a function that returns the
 * addresses of one route. The server's routes get them from
 * `localizedRoutes()`, and `href()` creates links to them. It has no code
 * of a server, so a browser can import it.
 *
 * ```ts
 * export const site = addresses((pattern) =>
 * 	pattern === "/{lang}/about"
 * 		? [
 * 				{ pattern: "/about", params: { lang: "en" } },
 * 				{ pattern: "/es/acerca-de", params: { lang: "es" } },
 * 			]
 * 		: undefined,
 * );
 * ```
 *
 * The function is called once for each pattern. `Patterns` limits the
 * patterns that `href()` and `alternates()` accept.
 *
 * @throws {TypeError} From `of()`, `href()`, and `alternates()`, when two
 * addresses of a route have the same pattern and the same host.
 */
export function addresses<Patterns extends string = string>(
	of: AddressesOf,
): Addresses<Patterns> {
	const known = new Map<string, readonly Address[]>();
	const listOf = (pattern: string) => {
		let list = known.get(pattern);
		if (!list) {
			list = Object.freeze([...(of(pattern) ?? [])]);
			const seen = new Set<string>();
			for (const address of list) {
				const key = `${address.host?.toLowerCase() ?? ""} ${address.pattern}`;
				if (seen.has(key)) {
					throw new TypeError(
						`Two addresses of ${pattern} have the pattern ${address.pattern}` +
							(address.host === undefined ? "" : ` on ${address.host}`),
					);
				}
				seen.add(key);
			}
			known.set(pattern, list);
		}
		return list;
	};

	return {
		of: listOf,
		href(pattern: string, params: Readonly<Record<string, string>> = {}) {
			const list = listOf(pattern);
			if (list.length === 0) return expand(pattern, params);

			const address = fitting(list, params);
			if (!address) {
				throw new TypeError(
					`The route ${pattern} has no address for the parameters ${JSON.stringify(params)}`,
				);
			}
			return hrefOf(address, params);
		},
		alternates(pattern: string, params: object = {}) {
			return listOf(pattern).map((address) => {
				const own = address.params ?? {};
				return {
					params: own,
					href: hrefOf(address, {
						...(params as Record<string, string>),
						...own,
					}),
				};
			});
		},
	};
}

/** Returns the first address whose `params` are among the given ones. */
export function fitting(
	list: readonly Address[],
	params: Readonly<Record<string, string>>,
): Address | undefined {
	return list.find((address) => {
		for (const name in address.params) {
			if (params[name] !== address.params[name]) return false;
		}
		return true;
	});
}

/** Returns an address with its parameters filled in, and with its host. */
export function hrefOf(
	address: Address,
	params: Readonly<Record<string, string>>,
): string {
	const path = expand(address.pattern, params);
	return address.host === undefined ? path : `//${address.host}${path}`;
}

/**
 * Returns whether a request's host is the host of an address. An address's
 * host without a port matches every port.
 */
export function isOnHost(rawHost: string, host: string): boolean {
	const asked = rawHost.toLowerCase();
	const own = host.toLowerCase();
	return asked === own || asked.replace(PORT, "") === own;
}

const PORT = /:\d+$/;
const TOKEN = /\{(\+?)([A-Za-z_][A-Za-z0-9_]*)\}/g;
const NOT_ASCII = /[^\0-\x7f]+/g;
const DOT_SEGMENT = /(?:^|\/)(?:\.|%2[Ee]){1,2}(?:\/|$)/;

// The path of a pattern with its parameters filled in, as the typed client
// makes it: a `{name}` is percent-encoded, as the server decodes it, and a
// `{+name}` is the rest of the path as the server gives it. Literal text
// that is not ASCII is encoded as a browser sends it, so that the path can
// be in a header.
function expand(
	pattern: string,
	params: Readonly<Record<string, string>>,
): string {
	let path = "";
	let last = 0;
	for (const match of pattern.matchAll(TOKEN)) {
		const [token, plus, name] = match;
		const value = params[name!];
		if (typeof value !== "string") {
			throw new TypeError(
				`The address ${pattern} requires the parameter "${name}" as a string`,
			);
		}

		path += pattern
			.slice(last, match.index)
			.replace(NOT_ASCII, encodeURIComponent);
		last = match.index + token.length;

		if (plus) {
			if (value !== "" && !value.startsWith("/")) {
				throw new TypeError(
					`The parameter "${name}" of the address ${pattern} matches the rest of the path: its value must be empty or start with a slash`,
				);
			}
			// These two would end the path.
			path += value.replaceAll("?", "%3F").replaceAll("#", "%23");
		} else {
			if (value === "") {
				throw new TypeError(
					`The parameter "${name}" of the address ${pattern} cannot be empty`,
				);
			}
			path += encodeURIComponent(value);
		}
	}
	path += pattern.slice(last).replace(NOT_ASCII, encodeURIComponent);

	// A segment of dots is taken out of a path before it is sent, and the
	// request would go to another route.
	if (DOT_SEGMENT.test(path)) {
		throw new TypeError(
			`The address ${pattern} cannot have these parameters: the path ${path} has a "." or ".." segment`,
		);
	}

	return path;
}
