/**
 * Key under which a chain declares the body that its routes accept. The key
 * exists only in types, and no context has it.
 *
 * A route's type gets the route's responses from what its hooks and its
 * handler return. The route's accepted body comes from the context, as the
 * handler's `body` does. The step that provides `body` also declares, under
 * this key, what a request must send for it. So this key follows the rule
 * of every context key: a later value replaces an earlier one.
 *
 * The key is a symbol, so that editors do not suggest it among the keys of
 * `ctx`.
 */
export const TAKES_BODY: unique symbol = Symbol.for("bartok.takes-body");

/**
 * Type that a body parser adds to the context's type, next to `body`: the
 * content types that the parser accepts, each with the body as a client
 * must send it, before the parser and its schema have processed it.
 *
 * ```ts
 * TakesBody<{ "application/json": NewArticle }>
 * TakesBody<{ "multipart/form-data": FormData; "text/*": string }>
 * ```
 *
 * A content type is written as in a parser's `contentTypes`: a media type
 * without parameters and in lower case, `text/*` for every subtype, or `*`
 * for any content type.
 */
export interface TakesBody<Types> {
	readonly [TAKES_BODY]?: [Types];
}

/**
 * Key under which a chain declares the schema input type that its routes
 * validate a body with, whatever its content type. The key exists only in
 * types, as {@link TAKES_BODY} does.
 */
export const CHECKS_BODY: unique symbol = Symbol.for("bartok.checks-body");

/**
 * Type that `schema({ body })` adds to the context's type, next to `body`:
 * the schema's input type. `schema({ body })` comes after a body parser,
 * whichever parser that is, so its type is declared separately from the
 * parser's. A client sends this type as each content type that the parser
 * accepts. Without a parser that declares its content types, a client sends
 * it as JSON.
 */
export interface ChecksBody<Input> {
	readonly [CHECKS_BODY]?: [Input];
}

/**
 * Key under which a chain declares the query that its routes accept, as
 * {@link TAKES_BODY} does for the body. The key exists only in types, and
 * no context has it.
 */
export const TAKES_QUERY: unique symbol = Symbol.for("bartok.takes-query");

/**
 * Type that a query schema adds to the context's type, next to `query`: the
 * schema's input type, which is the query before the schema has processed
 * it.
 */
export interface TakesQuery<Input> {
	readonly [TAKES_QUERY]?: [Input];
}

/**
 * Key under which a chain declares what its routes' handlers can return, as
 * `schema({ response })` does. The key exists only in types, as
 * {@link TAKES_BODY} does. The declaration nearest to a route applies to the
 * route's handler.
 */
export const ANSWERS: unique symbol = Symbol.for("bartok.answers");

/**
 * Type that `schema({ response })` adds to the context's type: the typed
 * responses that a handler can return.
 */
export interface Answers<Responses> {
	readonly [ANSWERS]?: [Responses];
}

/**
 * Type of what a handler can return, given its context: the responses that
 * the `ANSWERS` key declares, or else `Otherwise`, what the handler could
 * return without the key. A handler with declared responses can still
 * decline or rewrite the request.
 */
export type Held<Provides, Reroute, Otherwise> =
	typeof ANSWERS extends keyof Provides
		? Provides[typeof ANSWERS] extends [infer Responses] | undefined
			? Responses | Reroute
			: Otherwise
		: Otherwise;

/**
 * Bytes that a client can send to a route that reads bytes: the body types
 * that `fetch` sends unchanged.
 */
export type SentBytes = ArrayBuffer | ArrayBufferView | Blob;

/**
 * Content types that the form parser accepts, with what a client sends for
 * each.
 */
export interface FormTypes {
	"multipart/form-data": FormData;
	"application/x-www-form-urlencoded": URLSearchParams;
}

/**
 * Input that a route accepts, from its handler's context: `body` and `query`
 * when a step of the chain declared them, and nothing otherwise.
 *
 * `body` has a key for every content type that the route accepts, with the
 * type that a client sends as that content type.
 */
export type Taken<Requires, Provides> = WithQuery<
	Requires,
	Provides,
	Body<
		Marked<Requires, Provides, typeof TAKES_BODY>,
		Marked<Requires, Provides, typeof CHECKS_BODY>
	>
>;

// What is said under a key: by the chain of the route, or else by what the
// chain needs. `never` when neither says anything.
type Marked<Requires, Provides, Key> = Key extends keyof Provides
	? Sent<Provides[Key]>
	: Key extends keyof Requires
		? Sent<Requires[Key]>
		: never;

// A schema for the body says what is sent, and the parser as what.
type Body<Types, Checked> = [Checked] extends [never]
	? [Types] extends [never]
		? {}
		: { body: Types }
	: {
			body: [Types] extends [never]
				? { "application/json": Checked }
				: { [K in keyof Types]: Checked };
		};

// A route without a schema for its query is what it was without this.
type WithQuery<Requires, Provides, Body> =
	typeof TAKES_QUERY extends keyof Provides
		? Flat<Body & { query: Sent<Provides[typeof TAKES_QUERY]> }>
		: typeof TAKES_QUERY extends keyof Requires
			? Flat<Body & { query: Sent<Requires[typeof TAKES_QUERY]> }>
			: Body;

type Flat<T> = { [K in keyof T]: T[K] } & {};

type Sent<Marker> = Marker extends [infer Input] ? Input : never;
