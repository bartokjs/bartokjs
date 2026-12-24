import { addresses, byLanguage } from "bartokjs/localized-routes";

const languages = byLanguage({
	languages: {
		en: { prefix: "/" },
		tr: { paths: { "/about": "/hakkinda" } },
	},
});

/**
 * The addresses of the pages under `/intl`, for the app as it is built
 * with `ADDRESSES=1`: `/intl/about` and `/intl/tr/hakkinda`. A function of
 * the app's own, since the language is the second segment here: the
 * function of `byLanguage()` is asked for the rest of the pattern, and its
 * addresses are put back under `/intl`.
 */
export const site = addresses<"/intl/{lang}" | "/intl/{lang}/about">(
	(pattern) =>
		pattern.startsWith("/intl/")
			? languages(pattern.slice("/intl".length))?.map((address) => ({
					...address,
					pattern: "/intl" + (address.pattern === "/" ? "" : address.pattern),
				}))
			: undefined,
);
