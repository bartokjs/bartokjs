import { defineMeta } from "./composer.ts";
import { chain } from "./http.ts";

/** Object that `parseQuery()` returns for a query string. */
export type Query = Record<string, string | string[]>;

/**
 * Function that parses a query string into the value that a query schema
 * validates.
 */
export type QueryParser = (queryString: string) => unknown;

/**
 * Parses a query string into an object. A key that occurs once has its value
 * as a string, and a key that occurs more than once has its values as an
 * array, in the order that they were sent.
 *
 * ```ts
 * parseQuery("tag=a&limit=5"); // { tag: "a", limit: "5" }
 * parseQuery("tag=a&tag=b"); // { tag: ["a", "b"] }
 * ```
 *
 * Browser forms, `URLSearchParams`, and OpenAPI (the `form` style,
 * exploded) all write the query in this format, and it is the only format
 * that they agree on. Brackets and dots in a key are part of the key. Keys
 * and values are decoded as `URLSearchParams` decodes them. A `__proto__`
 * key is dropped.
 *
 * By default, `schema({ query })` validates the output of `parseQuery()`.
 * `queryParser()` sets another parser.
 *
 * @param queryString The query string, with or without its leading `?`.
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
const parserOfRoute = defineMeta<QueryParser>(parseQuery, "queryParser");

/**
 * Sets the parser that turns a query string into the value that
 * `schema({ query })` validates. The parser applies to the routes that come
 * after `queryParser()`: in an app to the app's routes, in a group to the
 * group's routes, and in a route's own chain to that route. The last one
 * wins.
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
 * @param parse Receives the query string without its `?`, or the empty
 * string when there is no query string. An error that it throws is handled
 * as an error that a hook throws.
 */
export function queryParser(parse: QueryParser) {
	return chain().meta(parserOfRoute, () => parse);
}

/**
 * Returns a query parser that parses, with a route's own query parser,
 * what `change` returns for the query string: for the alias of a route
 * whose query strings are written differently.
 */
export function queryParserAfter(
	route: object,
	change: (queryString: string) => string,
): QueryParser {
	const parse = parserOfRoute.get(route);
	return parse === parseQuery
		? // With the `?` that it takes off, so that it takes off no other.
			(queryString) => parseQuery("?" + change(queryString))
		: (queryString) => parse(change(queryString));
}

/**
 * Returns the request's query, parsed by the route's query parser. For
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
