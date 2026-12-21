/**
 * The key under which a chain says what body its routes take. Type only: no
 * context ever has it.
 *
 * A route's type has what the route answers from what its hooks and its
 * handler return. What a route takes comes from the same place the handler
 * gets it from, the context: the step that provides `body` also says, under
 * this key, what a request has to send for it. So it follows the rule of
 * every key, that the one that comes later replaces the one before it.
 *
 * It is a symbol so that it is not offered among the keys of `ctx`.
 */
export const TAKES_BODY: unique symbol = Symbol.for("bartok.takes-body");

/**
 * What a body parser adds to the type of the context, next to `body`: the
 * content types that it takes, each with the body as a client has to send
 * it, before the parser and its schema have worked on it.
 *
 * ```ts
 * TakesBody<{ "application/json": NewArticle }>
 * TakesBody<{ "multipart/form-data": FormData; "text/*": string }>
 * ```
 *
 * A content type is written as a parser's `contentTypes` has it: a media
 * type without parameters and in lower case, `text/*` for every subtype,
 * or `*` for anything.
 */
export interface TakesBody<Types> {
	readonly [TAKES_BODY]?: [Types];
}

/**
 * The key under which a chain says what its routes check a body against,
 * whatever its content type. Type only, as {@link TAKES_BODY} is.
 */
export const CHECKS_BODY: unique symbol = Symbol.for("bartok.checks-body");

/**
 * What `schema({ body })` adds to the type of the context, next to `body`:
 * the schema's input type. It comes after a parser and does not know which,
 * so it is said apart from what the parser says: a client sends this, as
 * every content type that the parser takes. Without a parser that says
 * anything, as JSON.
 */
export interface ChecksBody<Input> {
	readonly [CHECKS_BODY]?: [Input];
}

/**
 * The key under which a chain says what query its routes take, as
 * {@link TAKES_BODY} is for the body. Type only: no context ever has it.
 */
export const TAKES_QUERY: unique symbol = Symbol.for("bartok.takes-query");

/**
 * What a schema for the query adds to the type of the context, next to
 * `query`: the schema's input type, which is the query before the schema
 * has worked on it.
 */
export interface TakesQuery<Input> {
	readonly [TAKES_QUERY]?: [Input];
}

/**
 * The key under which a chain says what the handlers of its routes may
 * return, as `schema({ response })` does. Type only, as {@link TAKES_BODY}
 * is. The one nearest to a route is the one that holds its handler.
 */
export const ANSWERS: unique symbol = Symbol.for("bartok.answers");

/**
 * What `schema({ response })` adds to the type of the context: the typed
 * responses that a handler may return.
 */
export interface Answers<Responses> {
	readonly [ANSWERS]?: [Responses];
}

/**
 * What a handler may return, by the context that it sees: what the key
 * says, or else whatever it could return without it. A handler that is
 * held can still decline or send the request elsewhere.
 */
export type Held<Provides, Reroute, Otherwise> =
	typeof ANSWERS extends keyof Provides
		? Provides[typeof ANSWERS] extends [infer Responses] | undefined
			? Responses | Reroute
			: Otherwise
		: Otherwise;

/**
 * What a client can send where a route reads bytes: what `fetch` sends as
 * it is.
 */
export type SentBytes = ArrayBuffer | ArrayBufferView | Blob;

/** What the form parser takes, and what a client sends for each. */
export interface FormTypes {
	"multipart/form-data": FormData;
	"application/x-www-form-urlencoded": URLSearchParams;
}

/**
 * What a route takes, from the context its handler sees: `body` and `query`
 * when a step of the chain said so, and nothing otherwise.
 *
 * `body` has a key for every content type that the route takes, with what
 * a client sends as that type.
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
