import type { Address, AddressesOf, AddressQuery } from "./addresses.ts";

/** A language of `byLanguage()`. */
export interface LanguageOptions {
	/**
	 * What the language's paths start with. By default, a slash and the
	 * language's tag: `/es`. `"/"` is for a language without a prefix, such
	 * as the default language, or a language with a host of its own.
	 */
	prefix?: string;
	/** The host of the language's pages, for a language with its own domain. */
	host?: string;
	/**
	 * The language's paths, by the path that a route's pattern has after the
	 * language parameter: `{ "/articles/{id}": "/articulos/{id}" }`. The
	 * path of the pattern `/{lang}` is `"/"`. A translated path has the same
	 * parameters, and a path without an entry stays as it is.
	 *
	 * A function is called with each path in place of a lookup, and returns
	 * the translated path, or `undefined` for a path that stays as it is.
	 */
	paths?:
		| Readonly<Record<string, string>>
		| ((path: string) => string | undefined);
	/**
	 * Functions for the query strings of the language's addresses, such as
	 * one that translates the names of query parameters. Every address of
	 * the language has them as its `query`.
	 */
	query?: AddressQuery;
}

/** Options of `byLanguage()`. */
export interface ByLanguageOptions {
	/**
	 * Name of the path parameter that has the language. A route is localized
	 * when its pattern starts with this parameter as a whole segment. By
	 * default, `"lang"`, for patterns such as `/{lang}/products/{id}`, and
	 * `/{lang}{+rest}` for a catch-all route.
	 */
	param?: string;
	/**
	 * The languages, by the value that the parameter has for each, which is
	 * the language's tag: `en`, `es`, `pt-BR`. The first one is the default
	 * language of the redirects of `auto` and `root`.
	 */
	languages: Readonly<Record<string, LanguageOptions>>;
	/**
	 * Prefix of the paths that redirect to the client's language, such as
	 * `"/auto"`: `/auto/products/5` then redirects to `/products/5` or to
	 * `/es/productos/5`, by the request's `Accept-Language` header. The rest
	 * of such a path is the route's own, without a translation. A catch-all
	 * route has no such path. By default, there are no such paths.
	 */
	auto?: string;
	/**
	 * Whether `/` redirects to the home page in the client's language, which
	 * is the route `/{lang}`. For a site where every language has a prefix
	 * or a host. By default, `false`.
	 */
	root?: boolean;
}

/**
 * Creates the function of `addresses()` for routes whose patterns start
 * with a language parameter. Each language has an address for every such
 * route: its prefix, and its path for the rest of the pattern. Each
 * address has the language's tag as its `language`.
 *
 * ```ts
 * export const site = addresses(
 * 	byLanguage({
 * 		languages: {
 * 			en: { prefix: "/" },
 * 			es: {
 * 				paths: {
 * 					"/about": "/acerca-de",
 * 					"/articles/{id}": "/articulos/{id}",
 * 				},
 * 			},
 * 		},
 * 	}),
 * );
 * // /{lang}/articles/{id} is at /articles/{id} and at /es/articulos/{id}.
 * ```
 *
 * A catch-all route after the language, `/{lang}{+rest}`, has an address
 * in each language too: the language's prefix before the rest of the
 * path, and the route's own path with the language where the prefix is
 * the language's tag. Its path is not translated. When every language has
 * a prefix or a host, the route also responds at every other path, in the
 * language that the client prefers (`negotiated: "in-place"`). `auto` and
 * `root` add no redirect for it.
 *
 * For a route that needs other addresses, call the returned function from
 * a function of your own.
 *
 * @throws {TypeError} When a prefix or `auto` does not start with a slash,
 * and when `root` is set and a language has neither a prefix nor a host.
 * From the returned function, when a translated path does not start with a
 * slash, or does not have the parameters of the path that it translates.
 */
export function byLanguage(options: ByLanguageOptions): AddressesOf {
	const param = options.param ?? "lang";
	const first = `/{${param}}`;
	const { auto, root = false } = options;
	const languages = Object.entries(options.languages);
	for (const [tag, { prefix, host }] of languages) {
		if (prefix !== undefined && !prefix.startsWith("/")) {
			throw new TypeError(
				`byLanguage: the prefix of "${tag}" must start with a slash, as in "/${tag}". Got ${JSON.stringify(prefix)}`,
			);
		}
		if (root && prefix === "/" && host === undefined) {
			throw new TypeError(
				`byLanguage: \`root\` requires a prefix or a host for every language. The home page of "${tag}" is at /`,
			);
		}
	}
	// Whether a language has every path that is no other language's.
	const open = languages.some(
		([, { prefix, host }]) => prefix === "/" && host === undefined,
	);
	if (auto !== undefined && !auto.startsWith("/")) {
		throw new TypeError(
			`byLanguage: \`auto\` must start with a slash, as in "/auto". Got ${JSON.stringify(auto)}`,
		);
	}

	return (pattern) => {
		// A rest parameter stands for the slash before it too, so a
		// catch-all route's pattern has none after the language:
		// `/{lang}{+rest}`.
		const all = pattern.startsWith(first + "{+");
		if (pattern !== first && !pattern.startsWith(first + "/") && !all) {
			return undefined;
		}

		const path = pattern.slice(first.length) || "/";
		const list = languages.map(([tag, language]): Address => {
			const { prefix = "/" + tag, host, paths, query } = language;
			// The path of a catch-all route is its parameter alone, with
			// nothing to translate.
			const own = all
				? undefined
				: typeof paths === "function"
					? paths(path)
					: paths && Object.hasOwn(paths, path)
						? paths[path]
						: undefined;
			if (own !== undefined) {
				if (typeof own !== "string" || !own.startsWith("/")) {
					throw new TypeError(
						`byLanguage: the path of "${tag}" for ${path} must start with a slash. Got ${JSON.stringify(own)}`,
					);
				}
				if (tokensOf(own) !== tokensOf(path)) {
					throw new TypeError(
						`byLanguage: the path of "${tag}" for ${path} must have the same parameters. Got ${JSON.stringify(own)}`,
					);
				}
			}

			const rest = own ?? path;
			const address: Address = {
				// Where a language's prefix is its tag, a catch-all route's
				// address is the route's own path with that language, and
				// the route answers there itself. As a pattern of its own,
				// `/es{+rest}` would come before the other routes' own
				// paths, such as `/es/about`, which are to be redirected.
				pattern:
					all && prefix === "/" + tag
						? pattern
						: (prefix === "/" ? "" : prefix) + (rest === "/" ? "" : rest) ||
							"/",
				params: { [param]: tag },
				language: tag,
			};
			if (host !== undefined) address.host = host;
			if (query !== undefined) address.query = query;
			return address;
		});

		// A catch-all route has every path that no language has, where no
		// language has them all: in the client's language, and at the path
		// itself. A redirect would go to a path that may be another page's
		// in that language.
		if (all) {
			if (!open) list.push({ pattern: path, negotiated: "in-place" });
			return list;
		}

		// The paths without a language, which redirect to one. The root
		// first: it is the home page's `x-default` and its `negotiated()`.
		const negotiated = new Set<string>();
		if (root && path === "/") negotiated.add("");
		if (auto !== undefined) {
			negotiated.add((auto === "/" ? "" : auto) + (path === "/" ? "" : path));
		}
		for (const own of negotiated) {
			list.push({ pattern: own || "/", negotiated: true });
		}

		return list;
	};
}

const TOKEN = /\{\+?[A-Za-z_][A-Za-z0-9_]*\}/g;

// The parameters of a path, in an order of their own: a translated path
// can have them in another order.
function tokensOf(path: string): string {
	return (path.match(TOKEN) ?? []).sort().join();
}

/**
 * Creates a function for the `paths` of a language that translates a path
 * one segment at a time, from the language's words for whole segments:
 * with `{ products: "productos" }`, `/products/{id}` is `/productos/{id}`. A
 * segment without an entry stays as it is, and so does a segment with a
 * parameter.
 *
 * A word has one translation wherever it is in a path. A table of whole
 * paths can translate it differently in each.
 *
 * ```ts
 * byLanguage({
 * 	languages: {
 * 		es: { paths: bySegment({ products: "productos", about: "acerca-de" }) },
 * 	},
 * });
 * ```
 */
export function bySegment(
	words: Readonly<Record<string, string>>,
): (path: string) => string {
	return (path) =>
		path
			.split("/")
			.map((segment) =>
				Object.hasOwn(words, segment) ? words[segment]! : segment,
			)
			.join("/");
}
