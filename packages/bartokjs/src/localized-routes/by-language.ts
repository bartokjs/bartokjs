import type { Address, AddressesOf } from "./addresses.ts";

/** A language of `byLanguage()`. */
export interface LanguagePaths {
	/**
	 * What the language's paths start with. By default, a slash and the
	 * language's tag: `/tr`. `"/"` is for a language without a prefix, such
	 * as the default language, or a language with a host of its own.
	 */
	prefix?: string;
	/** The host of the language's pages, for a language with its own domain. */
	host?: string;
	/**
	 * The language's words for path segments, by the segment in the routes'
	 * patterns: `{ products: "urunler" }`. A segment without an entry stays
	 * as it is.
	 */
	words?: Readonly<Record<string, string>>;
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
	languages: Readonly<Record<string, LanguagePaths>>;
}

/**
 * Creates the function of `addresses()` for routes whose patterns start
 * with a language parameter. Each language has an address for every such
 * route: its prefix, and the rest of the pattern with the language's words
 * for the segments.
 *
 * ```ts
 * export const site = addresses(
 * 	byLanguage({
 * 		languages: {
 * 			en: { prefix: "/" },
 * 			tr: { words: { products: "urunler", about: "hakkinda" } },
 * 		},
 * 	}),
 * );
 * // /{lang}/products/{id} is at /products/{id} and at /tr/urunler/{id}.
 * ```
 *
 * Only whole segments are translated, and a segment with a parameter stays
 * as it is. For a route that needs other addresses, call the returned
 * function from a function of your own.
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

		const segments = pattern.slice(first.length).split("/").slice(1);
		return languages.map(([tag, language]): Address => {
			const { prefix = "/" + tag, host, words = {} } = language;
			const rest = segments
				.map(
					(segment) =>
						"/" + (Object.hasOwn(words, segment) ? words[segment]! : segment),
				)
				.join("");
			const address: Address = {
				pattern: (prefix === "/" ? "" : prefix) + rest || "/",
				params: { [param]: tag },
			};
			if (host !== undefined) address.host = host;
			return address;
		});
	};
}
