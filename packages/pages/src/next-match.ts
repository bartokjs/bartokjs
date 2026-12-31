// The next page for a path, after one declined in the browser: Bartok's
// own route matcher over the pages' patterns, since the finder that the
// route compiler generates only knows the first. A module of its own, which
// the client imports when a page first declines: an app whose pages never
// do has nothing of it.
import { RouteMatcher } from "bartokjs";
import type { Found } from "./client.ts";
import { withoutTrailingSlash } from "./payload.ts";

// The name of a catch-all page's parameter.
const CATCH_ALL = /\{\+([^}]+)\}$/;

/**
 * Creates a function that finds the page for a path as the server's router
 * does after routes declined: the most specific page that is not one of
 * `declined`.
 *
 * @param patterns The pages' patterns, in the order of the routes. A page
 * without one is never found.
 */
export function nextMatch(
	patterns: readonly (string | undefined)[],
): (path: string, declined: ReadonlySet<number>) => Found {
	const matcher = new RouteMatcher<number>();
	patterns.forEach((pattern, route) => {
		if (pattern !== undefined) matcher.add("GET", pattern, route);
	});

	return (path, declined) => {
		// As `matcher()` finds the first page: a slash at the end is ignored.
		const bare = withoutTrailingSlash(path);
		const found = matcher.findNext("GET", bare || "/", declined);
		if (!found.found) return { found: false };

		// A catch-all at the root has the slash as its parameter, which the
		// server's page does not have either.
		const rest = bare === "" && CATCH_ALL.exec(patterns[found.data]!)?.[1];
		return {
			found: true,
			data: found.data,
			params: rest ? { ...found.params, [rest]: "" } : found.params,
		};
	};
}
