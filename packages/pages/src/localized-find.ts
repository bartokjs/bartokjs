// The browser's finder for an app with localized routes: the pages at the
// addresses of `bartokjs/localized-routes`, found as the server finds them.
import { addressMatcher, type Addresses } from "bartokjs/localized-routes";
import type { Find } from "./client.ts";
import { withoutTrailingSlash } from "./payload.ts";

const NOT_FOUND = Object.freeze({ found: false });

// The name of a catch-all page's parameter.
const CATCH_ALL = /\{\+([^}]+)\}$/;

/**
 * Creates the generated routes' finder for pages with localized addresses.
 * It finds a page at its addresses, with the parameters that the address
 * stands for. It does not find a page at the page's own path, unless that
 * path is one of the addresses: the server does not respond with the page
 * there either. A negotiated address that redirects is not found, so that
 * the browser requests it from the server. A page that responds at a path
 * in the visitor's language, such as a catch-all page of `byLanguage()` at
 * a path without a language, is found with the language that `language`
 * returns, or with the first of `languages` that the page has. The routes
 * plugin writes the call when it is given `addresses`.
 *
 * It matches with the server's route matcher and the rules of
 * `localizedRoutes()`, so the browser finds the page that the server would. A
 * slash at the end of the path is ignored, as `matcher()` ignores it.
 *
 * @param addresses The app's addresses, which the server's routes have too.
 * @param patterns The pages' own patterns, in the order of the routes.
 * @param host The host that the app is on, which decides between addresses
 * with a `host`. By default, `location.host`.
 * @param languages The languages that the visitor prefers, the first one
 * first. By default, `navigator.languages`.
 * @param language Chooses the language before `languages` are read, such as
 * the language that the visitor chose earlier. It is called each time such
 * a page is found, with the page's languages, and `languages` decide when
 * it returns none of them. The routes plugin passes the function that its
 * `clientLanguage` option names.
 */
export function localizedFind(
	addresses: Addresses<any>,
	patterns: readonly string[],
	host: string = location.host,
	languages: readonly string[] = navigator.languages,
	language?: (languages: readonly string[]) => string | null | undefined,
): Find {
	const matcher = addressMatcher(
		addresses,
		patterns,
		host,
		languages,
		language,
	);

	const at = (
		path: string,
		declined?: ReadonlySet<number>,
	): ReturnType<Find> => {
		const bare = withoutTrailingSlash(path);
		const found = matcher.match(bare || "/", declined);
		// A negotiated address that redirects is the server's to answer: the
		// client loads its document.
		if (!found || !("route" in found)) return NOT_FOUND;

		// A catch-all at the root has the slash as its parameter, which the
		// server's page does not have either.
		const rest = bare === "" && CATCH_ALL.exec(patterns[found.route]!)?.[1];
		return {
			found: true,
			data: found.route,
			params: rest ? { ...found.params, [rest]: "" } : found.params,
		};
	};

	const find: Find = (_method, path) => at(path);
	// After a page declined in the browser: the next page at the path, by
	// the same rules.
	find.next = at;
	return find;
}
