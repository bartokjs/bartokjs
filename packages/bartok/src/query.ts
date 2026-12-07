import { defineMeta } from "./composer.ts";
import { compose } from "./http.ts";

/** What `parseQuery` makes of a query string. */
export type Query = Record<string, string | string[]>;

/** What makes of a query string the value that a schema is given. */
export type QueryParser = (queryString: string) => unknown;

/**
 * Makes an object of a query string: a key that comes once has its value as
 * a string, and one that comes more than once has its values as an array,
 * in the order that they came.
 *
 * ```ts
 * parseQuery("tag=a&limit=5"); // { tag: "a", limit: "5" }
 * parseQuery("tag=a&tag=b"); // { tag: ["a", "b"] }
 * ```
 *
 * It is the one form that a form of a browser, `URLSearchParams` and
 * OpenAPI (the style `form`, exploded) all write. Brackets and dots in a
 * key are part of the key. Keys and values are decoded as `URLSearchParams`
 * decodes them. A key of `__proto__` is left out.
 *
 * It is what `schema({ query })` gives a schema unless `queryParser()`
 * names another.
 *
 * @param queryString The query string, with its `?` or without.
 */
export function parseQuery(queryString: string): Query {
	const result: Query = {};
	if (queryString === "" || queryString === "?") return result;

	for (const [key, value] of new URLSearchParams(queryString)) {
		// Setting it would make the value the prototype of the result.
		if (key === "__proto__") continue;

		// Not `key in result`: `toString` is a key like any other.
		if (!Object.hasOwn(result, key)) {
			result[key] = value;
			continue;
		}

		const current = result[key]!;
		if (typeof current === "string") result[key] = [current, value];
		else current.push(value);
	}

	return result;
}

// Which parser the routes use. Set through `queryParser()` alone: the value
// is a function, which `.meta()` would take for one that works the value
// out.
const parserOfRoute = defineMeta<QueryParser>("queryParser", parseQuery);

/**
 * Names what makes of a query string the value that `schema({ query })`
 * gives its schema, for the routes that come after it: in an app, the
 * routes of the app; in a group, those of the group; in the chain of one
 * route, that route. The last one counts.
 *
 * ```ts
 * import { parse } from "qs";
 *
 * const app = bartok()
 * 	.use(queryParser(parse)) // `filter[status]=open` for these routes
 * 	.get("/notes", schema({ query: Filter }), …)
 * 	// And for this one, the string as it came.
 * 	.get("/search", queryParser((raw) => raw), schema({ query: Raw }), …);
 * ```
 *
 * @param parse Is given the query string without its `?`, the empty string
 * where there is none. What it throws is an error like that of any hook.
 */
export function queryParser(parse: QueryParser) {
	return compose().meta(parserOfRoute, () => parse);
}

/**
 * The query of a request, as the parser of its route makes it. For
 * `schema()`.
 */
export function queryOf(ctx: {
	request: { readonly queryString: string };
}): unknown {
	const parse = parserOfRoute.get(ctx);
	const queryString = ctx.request.queryString;
	// The parser of Bartok takes the `?` off itself, and no second one that
	// may follow it. Another is given the string without it, as the parsers
	// that there are expect it.
	return parse === parseQuery
		? parseQuery(queryString)
		: parse(queryString.slice(1));
}
