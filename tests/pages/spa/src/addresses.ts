import { addresses, byLanguage } from "bartokjs/localized-routes";

const languages = byLanguage({
	languages: {
		en: { prefix: "/" },
		tr: { paths: { "/about": "/hakkinda" } },
	},
});

// Every language has a prefix here: a catch-all page after the language
// then has the paths without a language too, in the visitor's language.
const prefixed = byLanguage({ languages: { en: {}, tr: {} } });

const under = (prefix: string, of: typeof languages) => (pattern: string) =>
	of(pattern.slice(prefix.length))?.map((address) => ({
		...address,
		pattern: prefix + (address.pattern === "/" ? "" : address.pattern),
	}));

/**
 * The addresses of the pages under `/intl` and `/shop`, for the app as it
 * is built with `ADDRESSES=1`: `/intl/about` and `/intl/tr/hakkinda`,
 * `/shop/en` and `/shop/tr`. A function of the app's own, since the language
 * is the second segment here: the function of `byLanguage()` is asked for
 * the rest of the pattern, and its addresses are put back under the folder.
 */
export const site = addresses<
	| "/intl/{lang}"
	| "/intl/{lang}/about"
	| "/shop/{lang}"
	| "/shop/{lang}{+missing}"
>((pattern) =>
	pattern.startsWith("/intl/")
		? under("/intl", languages)(pattern)
		: pattern.startsWith("/shop/")
			? under("/shop", prefixed)(pattern)
			: undefined,
);
