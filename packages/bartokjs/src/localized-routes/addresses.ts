// The addresses of routes, without anything of a server: a browser imports
// this file too, for its links.
import type { PathParams } from "../route-pattern.ts";

/**
 * Functions that change a query string between the form that an address
 * has it in and the form that the address's route reads, such as query
 * parameters with translated names. Each receives a query string without
 * its `?`, which is empty for a request without one, and returns one.
 */
export interface AddressQuery {
	/**
	 * Receives the query string of a request for the address, and returns
	 * the query string that the route's query parser gets: what
	 * `schema({ query })` validates. `ctx.request.queryString` stays as the
	 * client sent it.
	 */
	toRoute?: (queryString: string) => string;
	/**
	 * Receives a query string in the route's form, and returns the query
	 * string for the address. `localizedRoutes()` calls it for the query
	 * string of a request that a negotiated address redirects to the
	 * address.
	 */
	fromRoute?: (queryString: string) => string;
}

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
	 * port, it matches every port, and a link from a page on a port goes to
	 * that port (`at()`). Without this property, the address is on every
	 * host.
	 */
	host?: string;
	/**
	 * Language of the address's pages, as a language tag: `"es"`, `"pt-BR"`.
	 * `hreflang()` returns the addresses that have one, and a negotiated
	 * address redirects to one of them.
	 */
	language?: string;
	/**
	 * Whether the address is for every language. With `true`,
	 * `localizedRoutes()` redirects a `GET` request for it to the route's
	 * address in the language that the client prefers, by the request's
	 * `Accept-Language` header. With `"in-place"`, the route responds at
	 * the address itself, with the `params` of its address in that
	 * language, and without a redirect: for a page that has no address of
	 * its own for a path, such as a 404 page. Such an address has no
	 * `params`, and `href()` and `alternates()` leave it out.
	 */
	negotiated?: boolean | "in-place";
	/**
	 * Functions for the query strings of the address, where they are not
	 * written as the route reads them. Without it, a query string is the
	 * same for the address and for the route. They are not called for an
	 * address that has the route's own pattern.
	 */
	query?: AddressQuery;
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
	/** The address's language, when it has one. */
	language?: string;
}

/** A link between the versions of a page, from `hreflang()`. */
export interface HreflangLink {
	/**
	 * The language of the version, or `"x-default"` for the address that
	 * redirects to the client's language.
	 */
	hreflang: string;
	/** The absolute URL of the version. */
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
	 * Returns every address of a route that is a page, for the links
	 * between the versions of the page, such as a language switcher. Each
	 * address has its own `params`, and takes the other parameters from the
	 * ones that are given. A route without addresses has none. See
	 * `hreflang()` for the `<link rel="alternate" hreflang>` elements.
	 *
	 * ```ts
	 * site.alternates("/{lang}/products/{id}", { id: "5" });
	 * // [{ params: { lang: "en" }, href: "/en/products/5", language: "en" },
	 * //  { params: { lang: "es" }, href: "/es/productos/5", language: "es" }]
	 * ```
	 */
	alternates<const Pattern extends Patterns>(
		pattern: Pattern,
		params?: Partial<PathParams<NoInfer<Pattern>>>,
	): Alternate[];
	/**
	 * Returns the links between the versions of a page, for its
	 * `<link rel="alternate" hreflang>` elements: the absolute URL of every
	 * address that has a `language`, and the route's negotiated address as
	 * `x-default`, when it has one. Every version of the page has the same
	 * links, its own among them.
	 *
	 * ```ts
	 * site.hreflang("/{lang}/products/{id}", "https://example.com", { id: "5" });
	 * // [{ hreflang: "en", href: "https://example.com/en/products/5" },
	 * //  { hreflang: "es", href: "https://example.com/es/productos/5" }]
	 * ```
	 *
	 * @param base A URL of the site, such as its origin, or the request's
	 * `toURL()`. An address without a host has its origin, and an address
	 * with a host has its scheme.
	 * @param params The route's other parameters.
	 */
	hreflang<const Pattern extends Patterns>(
		pattern: Pattern,
		base: string | URL,
		params?: Partial<PathParams<NoInfer<Pattern>>>,
	): HreflangLink[];
	/**
	 * Returns the route's negotiated address for the given parameters: the
	 * path that redirects to the page in the client's language, for a link
	 * that goes to readers of every language. Returns `undefined` for a route
	 * without a negotiated address. For a route with several, the address is
	 * the first of them.
	 *
	 * ```ts
	 * site.negotiated("/{lang}/products/{id}", { id: "5" });
	 * // "/auto/products/5"
	 * ```
	 *
	 * @param params The parameters of the address, which are the route's
	 * without the language.
	 * @throws {TypeError} When a parameter of the address is missing, and
	 * when the path would have a `.` or `..` segment.
	 */
	negotiated<const Pattern extends Patterns>(
		pattern: Pattern,
		params?: Partial<PathParams<NoInfer<Pattern>>>,
	): string | undefined;
	/**
	 * Returns these addresses for the links of one page: `href()`,
	 * `alternates()`, and `negotiated()` then return an address with a `host`
	 * as that page links to it. An address on the page's own host is a path, and an address on
	 * another host has the page's port, unless its `host` has a port: on
	 * `http://localhost:5173`, a link to an address on `es.localhost` is
	 * `//es.localhost:5173/…`.
	 *
	 * ```ts
	 * const here = site.at(ctx.request.toURL() ?? "https://example.com");
	 * here.href("/{lang}/about", { lang: "es" });
	 * ```
	 *
	 * @param base The page's URL: the request's on the server, and
	 * `location.href` in a browser.
	 * @throws {TypeError} For a `base` that is no absolute URL.
	 */
	at(base: string | URL): Addresses<Patterns>;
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
 * 				{ pattern: "/en/about", params: { lang: "en" } },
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
				let key = `${address.host?.toLowerCase() ?? ""} ${address.pattern}`;
				// Two addresses with one pattern are still two where the
				// pattern has a parameter that each has a value of its own
				// for: a route that answers at its own path for two
				// languages, `/{lang}{+rest}` for `en` and for `es`.
				for (const name in address.params) {
					if (
						address.pattern.includes(`{${name}}`) ||
						address.pattern.includes(`{+${name}}`)
					) {
						key += ` ${name}=${address.params[name]}`;
					}
				}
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

	// `here` is the host of the page that links, with its port.
	const made = (here?: string): Addresses<Patterns> => ({
		of: listOf,
		at: (base) => made(new URL(base).host),
		href(pattern: string, params: Readonly<Record<string, string>> = {}) {
			const list = listOf(pattern);
			if (list.length === 0) return expand(pattern, params);

			const address = fitting(list, params);
			if (!address) {
				throw new TypeError(
					`The route ${pattern} has no address for the parameters ${JSON.stringify(params)}`,
				);
			}
			return hrefOf(address, params, here);
		},
		alternates(pattern: string, params: object = {}) {
			return listOf(pattern)
				.filter((address) => !address.negotiated)
				.map((address) => {
					const own = address.params ?? {};
					const alternate: Alternate = {
						params: own,
						href: hrefOf(
							address,
							{ ...(params as Record<string, string>), ...own },
							here,
						),
					};
					if (address.language !== undefined) {
						alternate.language = address.language;
					}
					return alternate;
				});
		},
		negotiated(pattern: string, params: object = {}) {
			const address = listOf(pattern).find((address) => address.negotiated);
			return (
				address &&
				hrefOf(
					address,
					{ ...(params as Record<string, string>), ...address.params },
					here,
				)
			);
		},
		hreflang(pattern: string, base: string | URL, params: object = {}) {
			const links: HreflangLink[] = [];
			const list = listOf(pattern);
			const link = (hreflang: string, address: Address) => {
				// One link for a language, and one default.
				if (links.some((made) => made.hreflang === hreflang)) return;
				// With the port of the base, for an address on another host.
				const href = hrefOf(
					address,
					{ ...(params as Record<string, string>), ...address.params },
					new URL(base).host,
				);
				links.push({ hreflang, href: new URL(href, base).href });
			};
			for (const address of list) {
				if (!address.negotiated && address.language !== undefined) {
					link(address.language, address);
				}
			}
			for (const address of list) {
				if (address.negotiated) link("x-default", address);
			}
			return links;
		},
	});

	return made();
}

/**
 * Returns the first address whose `params` are among the given ones. A
 * negotiated address stands for no parameters, and is left out.
 */
export function fitting(
	list: readonly Address[],
	params: Readonly<Record<string, string>>,
): Address | undefined {
	return list.find((address) => {
		if (address.negotiated) return false;
		for (const name in address.params) {
			if (params[name] !== address.params[name]) return false;
		}
		return true;
	});
}

/**
 * Returns an address with its parameters filled in, and with its host.
 *
 * @param here The host of the page or the request that the address is for,
 * with its port. From there, an address on the same host is a path, and an
 * address on another host has that port, unless its own host has one.
 */
export function hrefOf(
	address: Address,
	params: Readonly<Record<string, string>>,
	here?: string,
): string {
	const path = expand(address.pattern, params);
	const { host } = address;
	if (host === undefined) return path;
	if (here === undefined) return `//${host}${path}`;
	// A path with two slashes at its start would name another host.
	if (isOnHost(here, host) && !path.startsWith("//")) return path;
	return `//${host}${PORT.test(host) ? "" : (PORT.exec(here)?.[0] ?? "")}${path}`;
}

/**
 * Returns the query string of a request that a negotiated address
 * redirects to an address, as the address has it.
 *
 * @param queryString The request's query string, with its `?`, or empty.
 * @returns The query string with its `?`, or empty.
 */
export function queryFor(address: Address, queryString: string): string {
	const change = address.query?.fromRoute;
	if (!change) return queryString;
	const changed = change(queryString.slice(1));
	return changed === "" ? "" : "?" + changed;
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
