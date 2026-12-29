import { addresses, byLanguage } from "bartokjs/localized-routes";
import type { Pattern } from "./routes.react.gen.ts";

/**
 * The pages' addresses: English without a prefix, Turkish under `/tr` with
 * paths of its own, and French on a host of its own. The server's routes and the browser's are both
 * given them (`addresses` in `vite.config.ts`), and the pages make their
 * links of them. The patterns that a link can be made of are the pages'
 * own, which the generated routes have as a type.
 */
export const site = addresses<Pattern>(
	byLanguage({
		languages: {
			// With its host, since another language has its paths on another.
			en: { prefix: "/", host: "localhost" },
			tr: {
				paths: {
					"/about": "/hakkinda",
					"/products/{id}": "/urunler/{id}",
				},
				// A query string of its own, the app's own way: one name.
				query: {
					toRoute: (queryString) => queryString.replace(/\bnereden=/g, "from="),
					fromRoute: (queryString) =>
						queryString.replace(/\bfrom=/g, "nereden="),
				},
			},
			// Chromium finds every name under `localhost` on this machine.
			fr: {
				prefix: "/",
				host: "fr.localhost",
				paths: { "/about": "/a-propos" },
			},
		},
		// A path for a link that is given to everybody: `/auto/about`.
		auto: "/auto",
	}),
);
