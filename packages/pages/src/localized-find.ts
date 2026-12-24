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
 * stands for, and says where the server redirects a path
 * (`find.redirect()`). A negotiated address is not found, so that the
 * browser requests it from the server. The routes plugin writes the call
 * when it is given `addresses`.
 *
 * It matches with the server's route matcher and the rules of
 * `localizedRoutes()`, so the browser finds the page that the server would. A
 * slash at the end of the path is ignored, as `matcher()` ignores it.
 *
 * @param addresses The app's addresses, which the server's routes have too.
 * @param patterns The pages' own patterns, in the order of the routes.
 * @param host The host that the app is on, which decides between addresses
 * with a `host`. By default, `location.host`.
 */
export function localizedFind(
	addresses: Addresses<any>,
	patterns: readonly string[],
	host: string = location.host,
): Find {
	const matcher = addressMatcher(addresses, patterns, host);

	const find: Find = (_method, path) => {
		const bare = withoutTrailingSlash(path);
		const found = matcher.match(bare || "/");
		// A path that the server redirects is no page here, and a negotiated
		// address is the server's to answer: the client loads its document.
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

	find.redirect = (path, search) => {
		const found = matcher.match(withoutTrailingSlash(path) || "/", search);
		return found && "redirect" in found ? found.redirect : undefined;
	};

	return find;
}
