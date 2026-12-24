import { addresses, byLanguage } from "bartokjs/localized-routes";

/**
 * The pages' addresses: English without a prefix, and Turkish under `/tr`
 * with paths of its own. The server's routes and the browser's are both
 * given them (`addresses` in `vite.config.ts`), and the pages make their
 * links of them.
 */
export const site = addresses<
	"/{lang}" | "/{lang}/about" | "/{lang}/products/{id}"
>(
	byLanguage({
		languages: {
			en: { prefix: "/" },
			tr: {
				paths: {
					"/about": "/hakkinda",
					"/products/{id}": "/urunler/{id}",
				},
			},
		},
		// A path for a link that is given to everybody: `/auto/about`.
		auto: "/auto",
	}),
);
