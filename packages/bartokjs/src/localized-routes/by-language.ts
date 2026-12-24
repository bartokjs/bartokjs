import type { Address, AddressesOf } from "./addresses.ts";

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
		Readonly<Record<string, string>> | ((path: string) => string | undefined);
}

/** Options of `byLanguage()`. */
export interface ByLanguageOptions {
	/**
	 * Name of the path parameter that has the language. A route is localized
	 * when its pattern starts with this parameter as a whole segment. By
	 * default, `"lang"`, for patterns such as `/{lang}/products/{id}`.
	 */
	param?: string;
	/** The languages, by the value that the parameter has for each. */
	languages: Readonly<Record<string, LanguageOptions>>;
}

/**
 * Creates the function of `addresses()` for routes whose patterns start
 * with a language parameter. Each language has an address for every such
 * route: its prefix, and its path for the rest of the pattern.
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
 * For a route that needs other addresses, call the returned function from
 * a function of your own.
 *
 * @throws {TypeError} From the returned function, when a translated path
 * does not start with a slash, or does not have the parameters of the path
 * that it translates.
 */
export function byLanguage(options: ByLanguageOptions): AddressesOf {
	const param = options.param ?? "lang";
	const first = `/{${param}}`;
	const languages = Object.entries(options.languages);
	for (const [tag, { prefix }] of languages) {
		if (prefix !== undefined && !prefix.startsWith("/")) {
			throw new TypeError(
				`byLanguage: the prefix of "${tag}" must start with a slash, as in "/${tag}". Got ${JSON.stringify(prefix)}`,
			);
		}
	}

	return (pattern) => {
		if (pattern !== first && !pattern.startsWith(first + "/")) {
			return undefined;
		}

		const path = pattern.slice(first.length) || "/";
		return languages.map(([tag, language]): Address => {
			const { prefix = "/" + tag, host, paths } = language;
			const own =
				typeof paths === "function"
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
				pattern:
					(prefix === "/" ? "" : prefix) + (rest === "/" ? "" : rest) || "/",
				params: { [param]: tag },
			};
			if (host !== undefined) address.host = host;
			return address;
		});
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
