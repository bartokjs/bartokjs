// Everything that is imported here is a type: a program that uses the
// client gets this file and nothing of the server.
import type { App, RouteDef, RoutesOf } from "./app.ts";
import type { Awaitable } from "./composer.ts";
import type { Declares } from "./declared.ts";
import type { PathParams } from "./route-pattern.ts";
import type { SentBytes } from "./takes.ts";

/**
 * Another notation for what JSON is the usual one for: MessagePack, CBOR,
 * a notation that keeps a `Date` a `Date`. One object says how a value is
 * written and how it is read, for the server and for the client alike: it
 * is made in a file that both import.
 *
 * ```ts
 * export const msgpack = defineCodec({
 * 	contentType: "application/msgpack",
 * 	encode: (value) => pack(value),
 * 	decode: (body) => unpack(body),
 * });
 * ```
 *
 * On the server `parseEncoded(msgpack, schema)` reads a body with it, and
 * `encoded(msgpack, value)` answers with one. A client that is given it
 * (`codecs`) reads such a response, and sends a body with it when a call
 * names its content type.
 *
 * Either half can be left out by a program that only reads or only writes.
 */
export interface Codec<ContentType extends string = string> {
	/** The media type, without parameters and in lower case. */
	readonly contentType: ContentType;
	/** Writes a value as a body: a text, which is sent as UTF-8, or bytes. */
	encode?(value: unknown): string | Uint8Array;
	/**
	 * Reads a body. What it throws for a body that it cannot read is, on the
	 * server, answered with a 400.
	 */
	decode?(body: Uint8Array): unknown;
}

/**
 * Gives a {@link Codec} back as it is, with its content type in its type,
 * which is what a route's type and a call of the client go by, and with
 * which of its halves it has: a client reads the responses of a content
 * type whose codec has `decode`, and the type of their `body` says so.
 */
export function defineCodec<const C extends Codec>(codec: C): C {
	return codec;
}

/**
 * A codec for a content type that is JSON by another name, such as
 * `application/problem+json`. The client reads `application/json` by
 * itself and no other type, so a client that is to read such a response is
 * given this:
 *
 * ```ts
 * const options = {
 * 	codecs: [jsonCodec("application/problem+json")],
 * } satisfies ClientOptions;
 * ```
 *
 * The body keeps the type that the route says. On the server it is a codec
 * like any other, for `parseEncoded()` and `encoded()`.
 */
export function jsonCodec<const ContentType extends string>(
	contentType: ContentType,
): Required<Codec<ContentType>> {
	return {
		contentType,
		encode: (value) => JSON.stringify(value),
		decode: (body) => JSON.parse(new TextDecoder().decode(body)) as unknown,
	};
}

/** The request that a response answers, as a {@link ResponseReader} is given it. */
export interface ClientRequest {
	url: string;
	init: ClientRequestInit;
	/** What the client sends requests with: its `fetch` option, or the global one. */
	fetch: (url: string, init: ClientRequestInit) => Promise<Response>;
}

/**
 * Reads a response of one content type for the client, in place of the
 * client's own way. What it returns, or what that resolves to, is the
 * `body` of the result, and its type is the type of that body.
 *
 * It is given the response unread, and the request that it answers: one
 * that reads a stream of events can ask again where the stream broke off.
 */
export type ResponseReader = (
	response: Response,
	request: ClientRequest,
) => unknown;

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
	/**
	 * The notations that the client knows beside JSON, by their content
	 * types. A response of such a type is read with its codec, and a body is
	 * written with it when the call names its type (`contentType`).
	 *
	 * As with `readers`, the type of the options is given second: what the
	 * client reads is in the type of every `body`.
	 */
	codecs?: readonly Codec[];
	/**
	 * Functions that read a response of a content type, in place of the
	 * client's own way and before the codecs: the key is the media type
	 * without parameters and in lower case.
	 *
	 * ```ts
	 * const options = {
	 * 	readers: {
	 * 		"application/problem+json": async (response) =>
	 * 			new ProblemError(await response.json()),
	 * 	},
	 * } satisfies ClientOptions;
	 *
	 * const client = createClient<typeof api, typeof options>(options);
	 * ```
	 *
	 * The type of the options is given second, so that a response of such a
	 * type has what its reader returns as the type of its `body`. Readers
	 * and codecs are not taken without it: what the client reads is in the
	 * type of every `body`, which is `undefined` for a content type that
	 * nothing reads.
	 */
	readers?: Record<string, ResponseReader>;
}

// What `fetch` takes as a body, by the name that the platform's types have
// for it where they have one.
type SentBody = NonNullable<RequestInit["body"]>;

/** What the client gives `fetch` with the URL. */
export interface ClientRequestInit {
	method: string;
	headers: Headers;
	/**
	 * The body, as `fetch` takes it: a text for JSON, what a codec wrote,
	 * and what was given where the client sends it as it is.
	 */
	body?: SentBody;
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

// The content types that the client sends a body as without being told:
// what it makes of a value by itself.
type Unnamed =
	| "application/json"
	| "multipart/form-data"
	| "application/x-www-form-urlencoded"
	| "application/octet-stream";

// A content type of a parser as a call names it: `text/*` with its subtype
// written out, and any type with parameters if it has some.
type Named<Type> = Type extends "*" | "*/*"
	? string
	: Type extends `${infer Family}/*`
		? `${Family}/${string}`
		: Type | `${Type & string};${string}`;

// Whether a route takes nothing but bytes as a type that the client makes
// of a value: a text that is read as it was sent, a webhook's. Bytes are
// sent as they are, and as `application/octet-stream` unless the call
// names the type, so the call has to.
type BytesAlone<Type, Body> = Type extends "application/octet-stream"
	? false
	: 0 extends 1 & Body
		? false
		: [Body] extends [never]
			? false
			: [Body] extends [SentBytes]
				? true
				: false;

// The body as one content type, and whether the call has to say which.
type BodyAs<Type, Body> = Type extends Unnamed
	? BytesAlone<Type, Body> extends true
		? { body: Body; contentType: Named<Type> }
		: undefined extends Body
			? { body?: Body; contentType?: Type }
			: { body: Body; contentType?: Type }
	: | { body: Body; contentType: Named<Type> }
		| (undefined extends Body
				? { body?: undefined; contentType?: undefined }
				: never);

// The body, as the route's body parser says it has to be sent: one of
// these for each content type that the route takes. A route without a
// parser takes none.
type BodyOption<Takes> = Takes extends { body: infer Types }
	? { [Type in keyof Types]: BodyAs<Type, Types[Type]> }[keyof Types]
	: { body?: undefined; contentType?: undefined };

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

// One response that the route's type has, as the client gives it. What was
// declared for the route is among its responses in the types, and is none.
type Declared<R> =
	R extends Declares<number>
		? never
		: R extends {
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

// The readers that the type of a client's options has, by content type.
type ReadersOf<Options> = Options extends { readers: infer Readers }
	? string extends keyof Readers
		? {}
		: Readers
	: {};

// The content types that the codecs of a client's options read, in lower
// case as the client looks them up: `Sure` for the codecs whose type says
// that they have `decode`, as `defineCodec()` gives them, or else for
// those whose type leaves it open, as a `Codec` that is written by hand
// does. A codec that only writes reads nothing.
type CodecsOf<Options, Sure extends boolean> = Options extends {
	codecs: readonly (infer One)[];
}
	? One extends { contentType: infer ContentType extends string }
		? string extends ContentType
			? never
			: (
						One extends { decode: (...args: never[]) => unknown }
							? true
							: "decode" extends keyof One
								? false
								: "writes alone"
				  ) extends Sure
				? Lowercase<ContentType>
				: never
		: never
	: never;

/**
 * What a client reads beside `application/json`, as the type of its
 * options says it: its readers by content type, the content types that its
 * codecs read, and those that a codec may read.
 */
export interface ClientReads<Options = {}> {
	readers: ReadersOf<Options>;
	codecs: CodecsOf<Options, true>;
	maybe: CodecsOf<Options, false>;
}

// Said in place of readers or codecs whose type the client was not given.
// It would read with them all the same, and the types of the bodies would
// say that it does not.
type Untyped =
	"Give the type of the options second: createClient<typeof app, typeof options>(options)";

// The options as `createClient` takes them: readers and codecs only as
// the type of the options has them.
type OptionsArg<Options> = Options &
	Omit<ClientOptions, "readers" | "codecs"> & {
		readers?: Options extends { readers: infer Readers }
			? string extends keyof Readers
				? Untyped
				: Readers
			: Untyped;
		codecs?: Options extends { codecs: infer Codecs }
			? Codecs extends readonly (infer One)[]
				? [One] extends [{ contentType: infer ContentType }]
					? string extends ContentType
						? Untyped
						: Codecs
					: Codecs
				: Untyped
			: Untyped;
	};

// A content type without its parameters, in lower case.
type EssenceOf<ContentType> = ContentType extends `${infer Essence};${string}`
	? Lowercase<Essence>
	: ContentType extends string
		? Lowercase<ContentType>
		: never;

// A declared response as the client gives it, which depends on what the
// client reads.
type Reread<D, Reads extends ClientReads> = D extends {
	status: infer Status;
	contentType: infer ContentType;
	body: infer Body;
}
	? {
			status: Status;
			contentType: ContentType;
			body: BodyRead<ContentType, Body, Reads>;
			response: Response;
		}
	: never;

// The body of a declared response:
//
// - What the reader of its content type gives, when there is one.
// - What the route says, for JSON and for a type that a codec reads. Where
//   the type of a codec does not say whether it reads, that or `undefined`.
// - `undefined` for any other type, which the client leaves unread, and
//   for a response that has no content type and so no body.
// - `unknown` where the type does not say one content type: the client
//   reads by the type that comes.
type BodyRead<ContentType, Body, Reads extends ClientReads> = [
	ContentType,
] extends [undefined]
	? undefined
	: [ContentType] extends [string]
		? string extends ContentType
			? unknown
			: // A pattern, as `text/${string}`.
				{} extends Record<ContentType & string, 1>
				? unknown
				: EssenceOf<ContentType> extends infer Essence
					? Essence extends keyof Reads["readers"]
						? Reads["readers"][Essence] extends (
								...args: never[]
							) => infer Given
							? Awaited<Given>
							: Body
						: Essence extends "application/json" | Reads["codecs"]
							? Body
							: Essence extends Reads["maybe"]
								? Body | undefined
								: undefined
					: never
		: unknown;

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
 * - `body` is the parsed body of an `application/json` response, and
 *   `undefined` when the client read nothing: a response without a body,
 *   or one of another type. A client that was given codecs or readers
 *   reads the content types of those too. A `null` is one that the
 *   server sent as JSON.
 * - `response` is the response itself. Its body is unread when `body` is
 *   `undefined`: a type that the client does not read is read from here.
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

// The methods that the client has a function for, which are the ones that
// a route for every method is in the table as.
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

/**
 * The calls that a client of an app can make: for each, under its method
 * and its pattern (`"GET /articles/{slug}"`), what it takes and what it
 * gives. A route for every method is there under each of those that the
 * client has a function for.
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
type Patterns<Table, M extends string> = keyof Table extends infer Key
	? Key extends `${M} ${infer Pattern}`
		? Pattern
		: never
	: never;

type Entry<Table, Key> = Key extends keyof Table ? Table[Key] : never;

// A call looks up what the table has worked out and does nothing else with
// the routes: what a call costs the type checker must not depend on how
// many routes there are.
type Call<Table, M extends string, Reads extends ClientReads> = <
	Pattern extends Patterns<Table, M>,
>(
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
		? Reread<D, Reads> | UndeclaredResult<Exclude<KnownStatus, Status>>
		: never
>;

// What answers a `HEAD` for a pattern: the route for `HEAD`, or else what
// answers a `GET` there, as on the server.
type HeadEntry<Table, Pattern extends string> = Pattern extends unknown
	? `HEAD ${Pattern}` extends keyof Table
		? Table[`HEAD ${Pattern}`]
		: Entry<Table, `GET ${Pattern}`>
	: never;

// A declared response as a `HEAD` gets it: without its body.
type Headed<D> = D extends {
	status: infer Status;
	contentType: infer ContentType;
}
	? {
			status: Status;
			contentType: ContentType;
			body: undefined;
			response: Response;
		}
	: never;

// The methods that a table has routes for. Where it has one for `GET`,
// a `HEAD` is answered too.
type Methods<Table> = keyof Table extends infer Key
	? Key extends `${infer M} ${string}`
		? M | (M extends "GET" ? "HEAD" : never)
		: never
	: never;

type Found<Table, M extends string, Pattern extends string> = M extends "HEAD"
	? HeadEntry<Table, Pattern>
	: Entry<Table, `${M} ${Pattern}`>;

// The patterns that a method can call, a `HEAD` among them.
type PatternsAs<Table, M extends string> = Patterns<
	Table,
	M extends "HEAD" ? "HEAD" | "GET" : M
>;

type ArgsAs<Table, M extends string, Pattern extends string> =
	Found<Table, M, Pattern> extends { args: infer Args extends unknown[] }
		? Args
		: never;

type ResultAs<
	Table,
	M extends string,
	Pattern extends string,
	Reads extends ClientReads,
> =
	Found<Table, M, Pattern> extends {
		declared: infer D;
		status: infer Status;
	}
		? | (M extends "HEAD" ? Headed<D> : Reread<D, Reads>)
			| UndeclaredResult<Exclude<KnownStatus, Status>>
		: never;

/**
 * A client for the calls of a {@link RouteTable}: one function for each
 * method, and `request` for a method that is given as a string. `Reads`
 * is what it reads beside JSON, which the type of every body depends on:
 * `ClientReads<typeof options>`.
 */
export interface Client<Table, Reads extends ClientReads = ClientReads> {
	get: Call<Table, "GET", Reads>;
	post: Call<Table, "POST", Reads>;
	put: Call<Table, "PUT", Reads>;
	patch: Call<Table, "PATCH", Reads>;
	delete: Call<Table, "DELETE", Reads>;
	/**
	 * Sends a `HEAD`, which is answered as a `GET` is, without the body: to
	 * the route for `HEAD` of a path, or else to what answers a `GET` there.
	 * The `body` of the result is `undefined`, whatever content type the
	 * response says, and its headers are in `response`.
	 */
	head: <Pattern extends PatternsAs<Table, "HEAD">>(
		pattern: Pattern,
		...args: ArgsAs<Table, "HEAD", Pattern>
	) => Promise<ResultAs<Table, "HEAD", Pattern, Reads>>;
	options: Call<Table, "OPTIONS", Reads>;
	/**
	 * Calls a route with the method as a string: for a method that the
	 * client has no function for, as a route has it that was added with
	 * `route(method, …)`, and for a program that has the method as a value.
	 *
	 * ```ts
	 * await client.request("PURGE", "/cache/{key}", { params: { key } });
	 * ```
	 */
	request: <M extends Methods<Table>, Pattern extends PatternsAs<Table, M>>(
		method: M,
		pattern: Pattern,
		...args: ArgsAs<Table, M, Pattern>
	) => Promise<ResultAs<Table, M, Pattern, Reads>>;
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
 * answer. There is a function for `GET`, `POST`, `PUT`, `PATCH`, `DELETE`,
 * `HEAD` and `OPTIONS`, and `request(method, pattern, options)` for any
 * other method.
 *
 * A body is sent as what it is:
 *
 * - A `FormData` as `multipart/form-data`, and a `URLSearchParams` as
 *   `application/x-www-form-urlencoded`.
 * - Bytes (an `ArrayBuffer`, a view of one, a `Blob`) as they are, as
 *   `application/octet-stream` unless a `Blob` says its type.
 * - Anything else as JSON, a string too.
 *
 * `contentType` in a call says otherwise, and the types ask for it where
 * the route takes a body that would not be sent right without it:
 *
 * ```ts
 * await client.post("/notes", { body: "Hello", contentType: "text/plain" });
 * await client.put("/avatar", { body: bytes, contentType: "image/png" });
 * await client.post("/events", { body: event, contentType: "application/msgpack" });
 * ```
 *
 * A string is then sent as it is, and a value is written by the codec of
 * that type, which the client has to have been given (`codecs`). For a
 * route that takes more than one kind of body (`parseBody()`), each kind is
 * checked against what the route takes as that.
 *
 * The type to give is the app's, or a {@link RouteTable} of it that has
 * been given a name, which is checked faster for an app with many routes.
 *
 * A response is read when it is `application/json`, and left unread
 * otherwise, with `undefined` as its `body` and the `response` there to
 * read it from. What else the client reads is given to it: `codecs` for
 * other notations (`jsonCodec()` for JSON by another name), and `readers`
 * for anything (`readText`, `readBytes`, `eventStreamReader()`).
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
export function createClient<
	A extends object,
	Options extends ClientOptions = {},
>(
	// What is given can have more than the type that is named for it says:
	// a base URL that is known only when the program runs, for one.
	given: OptionsArg<Options> = {} as OptionsArg<Options>,
): Client<
	A extends App<any, any, any, any, any, any, any, any> ? RouteTable<A> : A,
	ClientReads<Options>
> {
	const options = given as ClientOptions;
	const { baseUrl = "", headers: defaults, querySerializer } = options;
	const base = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;

	// The global one is looked up when a request is sent, and not here.
	const send =
		options.fetch ??
		((url: string, init: ClientRequestInit) => fetch(url, init));

	// By content type. An object would also have what every object has.
	const codecs = new Map<string, Codec>();
	for (const codec of options.codecs ?? []) {
		codecs.set(codec.contentType.toLowerCase(), codec);
	}
	const readers = new Map(Object.entries(options.readers ?? {}));

	const call =
		(method: string) =>
		async (
			pattern: string,
			options: {
				params?: Record<string, string>;
				body?: unknown;
				contentType?: string;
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
				write(init, options.body, options.contentType, codecs);
			}
			if (options.signal) init.signal = options.signal;

			const response = await send(url, init);

			const contentType = response.headers.get("content-type") ?? undefined;
			const essence = contentType && essenceOf(contentType);
			// What nothing reads stays unread, and is in `response`.
			let body: unknown;
			// The answer to a `HEAD` says the type of a body that it does not have.
			if (essence && method !== "HEAD") {
				const reader = readers.get(essence);
				const decode = codecs.get(essence)?.decode;
				if (reader) {
					body = await reader(response, { url, init, fetch: send });
				} else if (decode) {
					body = decode(new Uint8Array(await response.arrayBuffer()));
				} else if (essence === JSON_TYPE) {
					body = await response.json();
				}
			}

			return { status: response.status, contentType, body, response };
		};

	return {
		get: call("GET"),
		post: call("POST"),
		put: call("PUT"),
		patch: call("PATCH"),
		delete: call("DELETE"),
		head: call("HEAD"),
		options: call("OPTIONS"),
		request: (method: string, ...rest: Parameters<ReturnType<typeof call>>) =>
			call(method)(...rest),
	} as Client<any> as never;
}

// A content type without its parameters, in lower case.
const essenceOf = (contentType: string): string =>
	contentType.split(";", 1)[0]!.trim().toLowerCase();

const JSON_TYPE = "application/json";
const OCTETS = "application/octet-stream";

// Puts the body of a call in the request, with its content type. `named`
// is the type that the call says, which the headers may say as well.
function write(
	init: ClientRequestInit,
	body: unknown,
	named: string | undefined,
	codecs: Map<string, Codec>,
): void {
	const headers = init.headers;

	// What `fetch` writes the type of, with the boundary between the parts.
	if (typeof FormData === "function" && body instanceof FormData) {
		headers.delete("content-type");
		init.body = body;
		return;
	}

	const type = named ?? headers.get("content-type") ?? undefined;
	const essence = type === undefined ? undefined : essenceOf(type);
	const encode =
		essence === undefined ? undefined : codecs.get(essence)?.encode;

	// The type to say when neither the call nor the headers say one. Without
	// one `fetch` says what it does by itself.
	let usual: string | undefined;

	if (encode) {
		init.body = encode(body) as SentBody;
	} else if (body instanceof URLSearchParams) {
		init.body = body;
	} else if (typeof Blob === "function" && body instanceof Blob) {
		init.body = body;
		if (!body.type) usual = OCTETS;
	} else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
		init.body = body as SentBody;
		usual = OCTETS;
	} else if (
		typeof body === "string" &&
		essence !== undefined &&
		essence !== JSON_TYPE
	) {
		init.body = body;
	} else if (
		essence === undefined ||
		// JSON by another name is written by its codec, above, as it is read
		// by it: the client takes nothing but this for JSON by itself.
		essence === JSON_TYPE ||
		// A parser for JSON can be told to take a text type, which a request
		// from another origin can be sent as without being asked about first.
		essence.startsWith("text/")
	) {
		init.body = JSON.stringify(body);
		usual = "application/json";
	} else {
		throw new TypeError(
			`The client cannot send this body as ${essence}: it is neither a string nor bytes, and the client was given no codec that writes that type (the option "codecs")`,
		);
	}

	if (named !== undefined) headers.set("content-type", named);
	else if (usual !== undefined && type === undefined) {
		headers.set("content-type", usual);
	}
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
