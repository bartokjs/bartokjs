// Everything that is imported here is a type: a program that uses the
// client gets this file and nothing of the server.
import type { App, RouteDef, RoutesOf } from "./app.ts";
import type { Awaitable } from "./composer.ts";
import type { PathParams } from "./route-pattern.ts";

export interface ClientOptions {
	/**
	 * What is put before every path: an origin (`https://api.example.com`),
	 * with a path if the app is served under one. Without it the paths are
	 * sent as they are, which works in a browser for its own origin.
	 */
	baseUrl?: string;
	/**
	 * Headers for every request, such as a token. A function is called for
	 * every request, so what it gives can change.
	 */
	headers?:
		| Record<string, string>
		| (() => Awaitable<Record<string, string> | undefined>);
	/** Sends the request, in place of the global `fetch`. */
	fetch?: (url: string, init: ClientRequestInit) => Promise<Response>;
	/**
	 * Writes a query that is given as an object, in place of the client's
	 * own way, and gives the query string without its `?`. For a server
	 * whose routes read the query with a parser of their own
	 * (`queryParser()`): what is named here has to write what that one
	 * reads, as `stringify` of `qs` does for its `parse`.
	 */
	querySerializer?: (query: Record<string, unknown>) => string;
}

/** What the client gives `fetch` with the URL. */
export interface ClientRequestInit {
	method: string;
	headers: Headers;
	body?: string;
	signal?: AbortSignal;
}

// A query as it is written in a URL, without its `?`.
function queryString(query: QueryInit): string {
	if (
		typeof query === "string" ||
		query instanceof URLSearchParams ||
		Symbol.iterator in query
	) {
		return new URLSearchParams(query as string).toString();
	}

	const params = new URLSearchParams();
	for (const key of Object.keys(query)) {
		const value = query[key];
		if (typeof value === "string") {
			params.append(key, value);
		} else if (Array.isArray(value)) {
			for (const item of value as string[]) params.append(key, item);
		} else if (value !== undefined) {
			// An object in an object is a dialect, and every parser has its own.
			throw new TypeError(
				`The query has neither a string nor an array as "${key}": the client writes those alone, unless it is given a querySerializer`,
			);
		}
	}
	return params.toString();
}

// Whether a query is an object with a key for each of its parts, which is
// what a serializer of the program's own is given.
function isRecord(
	query: QueryInit,
): query is Record<string, string | readonly string[] | undefined> {
	return (
		typeof query === "object" &&
		!(query instanceof URLSearchParams) &&
		!(Symbol.iterator in query)
	);
}

/**
 * What a query string can be given as: what `URLSearchParams` takes, and
 * an object as the server's `parseQuery` gives it, with an array for a
 * key that is to come more than once. A key without a value is left out.
 */
export type QueryInit =
	| string
	| URLSearchParams
	| Record<string, string | readonly string[] | undefined>
	| Iterable<[string, string]>;

// What a call takes beside the pattern, whatever the route.
interface CommonOptions {
	/** Headers for this request, over those of the client. */
	headers?: Record<string, string>;
	signal?: AbortSignal;
}

// The parameters of the pattern, which the client puts in the path.
type ParamsOption<Pattern extends string> = string extends Pattern
	? { params?: Record<string, string> }
	: [keyof PathParams<Pattern>] extends [never]
		? { params?: undefined }
		: { params: PathParams<Pattern> };

// The body, as the route's body parser says it has to be sent. A route
// without one takes none.
type BodyOption<Takes> = Takes extends { body: infer Body }
	? undefined extends Body
		? { body?: Body }
		: { body: Body }
	: { body?: undefined };

// One value of a query as it is written: once, or once for each.
type Written = string | readonly string[];

// What has to be given for a value that a schema takes as `T`. What can be
// written as it is stays: a string, with the literals that a schema names,
// and an array of them. An object keeps its keys, for a dialect that has
// objects. Everything else (a number, a date, the `unknown` of a schema
// that takes anything and makes a number of it) is a string when it is
// sent, so a string is what is asked for.
type WrittenAs<T, Otherwise> = unknown extends T
	? Otherwise
	: T extends string | undefined
		? T
		: T extends readonly (infer Item)[]
			? readonly WrittenAs<Item, string>[]
			: T extends Date | ((...args: never[]) => unknown)
				? Otherwise
				: T extends object
					? { [K in keyof T]: WrittenAs<T[K], Written> }
					: Otherwise;

/**
 * The query of a call, from the input type of the route's schema for it.
 * The keys stay, and so does which of them can be left out.
 */
export type QueryOf<Input> = unknown extends Input
	? QueryInit
	: Input extends readonly unknown[] | Date | ((...args: never[]) => unknown)
		? QueryInit
		: Input extends object
			? { [K in keyof Input]: WrittenAs<Input[K], Written> }
			: QueryInit;

// The query: typed when the route has a schema for it, and needed when the
// schema needs any of its keys.
type QueryOption<Takes> = Takes extends { query: infer Input }
	? {} extends QueryOf<Input>
		? {
				/**
				 * The query, as the route's schema takes it. An array is written
				 * as a key that comes once for each of its values, which is what
				 * the server's parser reads as an array, and a key without a value
				 * is left out.
				 */
				query?: QueryOf<Input>;
			}
		: {
				/**
				 * The query, as the route's schema takes it. An array is written
				 * as a key that comes once for each of its values, which is what
				 * the server's parser reads as an array, and a key without a value
				 * is left out.
				 */
				query: QueryOf<Input>;
			}
	: {
			/**
			 * The query string. The route has no schema for it, so it is
			 * anything that can be written as one. An array is written as a key
			 * that comes once for each of its values, which is what the server's
			 * parser reads as an array.
			 */
			query?: QueryInit;
		};

type Flat<T> = { [K in keyof T]: T[K] } & {};

/** What a call of a route takes beside the pattern. */
export type CallOptions<Pattern extends string, Takes> = Flat<
	ParamsOption<Pattern> & BodyOption<Takes> & QueryOption<Takes> & CommonOptions
>;

// The second argument can be left out when nothing in it is needed.
type CallArgs<Route> =
	Route extends RouteDef<any, infer Pattern, any, infer Takes>
		? {} extends CallOptions<Pattern, Takes>
			? [options?: CallOptions<Pattern, Takes>]
			: [options: CallOptions<Pattern, Takes>]
		: never;

// The status codes that have a meaning. A response with another one is as
// good as unknown to the types; it is told apart all the same when the
// program runs.
type KnownStatus =
	| 200
	| 201
	| 202
	| 203
	| 204
	| 205
	| 206
	| 207
	| 208
	| 226
	| 300
	| 301
	| 302
	| 303
	| 304
	| 305
	| 307
	| 308
	| 400
	| 401
	| 402
	| 403
	| 404
	| 405
	| 406
	| 407
	| 408
	| 409
	| 410
	| 411
	| 412
	| 413
	| 414
	| 415
	| 416
	| 417
	| 418
	| 421
	| 422
	| 423
	| 424
	| 425
	| 426
	| 428
	| 429
	| 431
	| 451
	| 500
	| 501
	| 502
	| 503
	| 504
	| 505
	| 506
	| 507
	| 508
	| 510
	| 511;

// One response that the route's type has, as the client gives it.
type Declared<R> = R extends {
	readonly status: infer Status;
	readonly contentType: infer ContentType;
	readonly $clientBody?: infer Body;
}
	? {
			status: Status;
			contentType: ContentType;
			body: Body;
			response: Response;
		}
	: never;

type StatusOf<R> = R extends { readonly status: infer Status } ? Status : never;

/**
 * A response that the route's type does not have: an error of the server
 * (500), an answer of something between the client and the server (502), a
 * path or a method that no route has (404, 405). Its body is whatever came.
 */
export interface UndeclaredResult<Status extends number = number> {
	status: Status;
	contentType: string | undefined;
	body: unknown;
	response: Response;
}

/**
 * What a call gives: one of the responses in the route's type, told apart
 * by `status`, or one that the type does not have.
 *
 * - `body` is the parsed body for JSON, the text for a text type, and
 *   `null` for a response without a body or of another type.
 * - `response` is the response itself. Its body is read already when
 *   `body` is not `null`.
 *
 * The statuses that the route does not declare are in the type too, with
 * an `unknown` body. So a branch for one status has the type of that
 * response, and what is left when the declared ones are dealt with is
 * `unknown`, not the last of them.
 */
export type CallResult<Route> =
	Route extends RouteDef<any, any, infer R, any>
		? Declared<R> | UndeclaredResult<Exclude<KnownStatus, StatusOf<R>>>
		: never;

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * The calls that a client of an app can make: for each, under its method
 * and its pattern (`"GET /articles/{slug}"`), what it takes and what it
 * gives. A route for every method is there under each.
 *
 * A client can be made from the app's type alone. For an app with many
 * routes, give its table a name first, as an interface:
 *
 * ```ts
 * interface Api extends RouteTable<typeof api> {}
 * const client = createClient<Api>();
 * ```
 *
 * It is the same client, and it is checked faster: TypeScript goes through
 * every route of a type that is inferred the first time each route is
 * called, which adds up when hundreds of routes are called. An interface it
 * takes as it is.
 */
export type RouteTable<A> = {
	[
		Route in RoutesOf<A> as Route extends {
			method: infer M extends string;
			pattern: infer Pattern extends string;
		}
			? `${M extends "" ? Method : M} ${Pattern}`
			: never
	]: Route extends RouteDef<any, any, infer R, any>
		? { args: CallArgs<Route>; declared: Declared<R>; status: StatusOf<R> }
		: never;
};

// The patterns that a method can call.
type Patterns<Table, M extends Method> = keyof Table extends infer Key
	? Key extends `${M} ${infer Pattern}`
		? Pattern
		: never
	: never;

type Entry<Table, Key> = Key extends keyof Table ? Table[Key] : never;

// A call looks up what the table has worked out and does nothing else with
// the routes: what a call costs the type checker must not depend on how
// many routes there are.
type Call<Table, M extends Method> = <Pattern extends Patterns<Table, M>>(
	pattern: Pattern,
	...args: Entry<Table, `${M} ${Pattern}`> extends {
		args: infer Args extends unknown[];
	}
		? Args
		: never
) => Promise<
	// Routes that share a method and a pattern (the earlier ones can decline
	// with `NO_MATCH`) are one entry whose parts are unions. The statuses that
	// are not declared are worked out here, from all of them together: done
	// for each route apart, what one route declares would be among the
	// undeclared ones of the other.
	Entry<Table, `${M} ${Pattern}`> extends {
		declared: infer D;
		status: infer Status;
	}
		? D | UndeclaredResult<Exclude<KnownStatus, Status>>
		: never
>;

/** A client for the calls of a {@link RouteTable}: one function for each method. */
export interface Client<Table> {
	get: Call<Table, "GET">;
	post: Call<Table, "POST">;
	put: Call<Table, "PUT">;
	patch: Call<Table, "PATCH">;
	delete: Call<Table, "DELETE">;
}

/**
 * Makes a client for an app, from the app's type:
 *
 * ```ts
 * import type { api } from "./server.ts";
 *
 * const client = createClient<typeof api>({ baseUrl: "https://example.com" });
 *
 * const result = await client.get("/articles/{slug}", { params: { slug } });
 * if (result.status === 200) show(result.body.article);
 * else if (result.status === 404) showNotFound();
 * else throw new Error(`Unexpected response: ${result.status}`);
 * ```
 *
 * A route is called by its method and its pattern, as it was added. The
 * parameters of the pattern, and the body when the route has a body parser,
 * are typed from the route; the result is typed from what the route can
 * answer.
 *
 * The type to give is the app's, or a {@link RouteTable} of it that has
 * been given a name, which is checked faster for an app with many routes.
 *
 * The client has the routes as types only: when it runs, it knows nothing
 * about them. It sends what it is told to, and reads the response by its
 * content type. It cannot check that a response is one that the route
 * declares. A status that the route does not declare has an `unknown` body
 * in the types, but a response with a declared status that did not come
 * from the route (another version of the server, a proxy) is given with the
 * route's type all the same.
 *
 * A request that gets no response at all rejects, as `fetch` does.
 */
export function createClient<A extends object>(
	options: ClientOptions = {},
): Client<
	A extends App<any, any, any, any, any, any, any, any> ? RouteTable<A> : A
> {
	const {
		baseUrl = "",
		headers: defaults,
		fetch: send,
		querySerializer,
	} = options;
	const base = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;

	const call =
		(method: string) =>
		async (
			pattern: string,
			options: {
				params?: Record<string, string>;
				body?: unknown;
				query?: QueryInit;
				headers?: Record<string, string>;
				signal?: AbortSignal;
			} = {},
		): Promise<UndeclaredResult> => {
			let url = base + expand(pattern, options.params);
			if (options.query !== undefined) {
				const query =
					querySerializer && isRecord(options.query)
						? querySerializer(options.query)
						: queryString(options.query);
				if (query) url += `?${query}`;
			}

			const headers = new Headers(
				typeof defaults === "function" ? await defaults() : defaults,
			);
			for (const name in options.headers) {
				headers.set(name, options.headers[name]!);
			}

			const init: ClientRequestInit = { method, headers };
			if (options.body !== undefined) {
				init.body = JSON.stringify(options.body);
				if (!headers.has("content-type")) {
					headers.set("content-type", "application/json");
				}
			}
			if (options.signal) init.signal = options.signal;

			const response = await (send ?? fetch)(url, init);

			const contentType = response.headers.get("content-type") ?? undefined;
			const essence = contentType?.split(";", 1)[0]!.trim().toLowerCase();
			let body: unknown = null;
			if (essence === "application/json" || essence?.endsWith("+json")) {
				body = await response.json();
			} else if (essence?.startsWith("text/")) {
				body = await response.text();
			}

			return { status: response.status, contentType, body, response };
		};

	return {
		get: call("GET"),
		post: call("POST"),
		put: call("PUT"),
		patch: call("PATCH"),
		delete: call("DELETE"),
	} as Client<any> as never;
}

const TOKEN = /\{(\+?)([A-Za-z_][A-Za-z0-9_]*)\}/g;
const DOT_SEGMENT = /(?:^|\/)(?:\.|%2[Ee]){1,2}(?:\/|$)/;

// The path of a pattern with its parameters filled in. A `{name}` is
// percent-encoded, as the server decodes it. A `{+name}` is the rest of the
// path and is sent as it is, as the server gives it.
function expand(
	pattern: string,
	params: Record<string, string> | undefined,
): string {
	const path = pattern.replace(TOKEN, (_, plus: string, name: string) => {
		const value = params?.[name];
		if (typeof value !== "string") {
			throw new TypeError(
				`The route ${pattern} needs the parameter "${name}" as a string`,
			);
		}

		if (plus) {
			if (value !== "" && !value.startsWith("/")) {
				throw new TypeError(
					`The parameter "${name}" of the route ${pattern} is the rest of a path: it has to be empty or start with a slash`,
				);
			}
			// These two would end the path.
			return value.replaceAll("?", "%3F").replaceAll("#", "%23");
		}

		if (value === "") {
			throw new TypeError(
				`The parameter "${name}" of the route ${pattern} cannot be empty`,
			);
		}
		return encodeURIComponent(value);
	});

	// A segment of dots is taken out of a path before it is sent, however it
	// is written, and the request would go to another route.
	if (DOT_SEGMENT.test(path)) {
		throw new TypeError(
			`The route ${pattern} cannot be called with these parameters: the path ${path} has a segment of dots, which does not reach a server`,
		);
	}

	return path;
}
