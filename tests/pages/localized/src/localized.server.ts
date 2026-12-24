import { chain, NO_MATCH } from "bartokjs";
import type { LocalizedRoutesOptions } from "bartokjs/localized-routes";

/**
 * What the app has for `localizedRoutes()` (`localized` in
 * `vite.config.ts`), which the server alone imports: the language that a
 * visitor chose, read from a cookie, and a chain for the Turkish addresses,
 * which a request can close with a header. A page's data is behind the same
 * chain as the page.
 */
export const localized: LocalizedRoutesOptions = {
	language: (ctx) =>
		/\blang=(\w+)/.exec(ctx.request.headers.get("cookie") ?? "")?.[1],
	use: (address) =>
		address.language === "tr"
			? chain().beforeHandler((ctx) =>
					ctx.request.headers.has("x-closed") ? NO_MATCH : undefined,
				)
			: undefined,
};
