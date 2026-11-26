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
 * body as a client has to send it, before the parser and its schema have
 * worked on it. For a schema that is the schema's input type.
 */
export interface TakesBody<Input> {
	readonly [TAKES_BODY]?: [Input];
}

/**
 * What a route takes, from the context its handler sees: `{ body: ... }`
 * when a step of the chain said so, and nothing otherwise.
 */
export type Taken<Requires, Provides> = typeof TAKES_BODY extends keyof Provides
	? { body: Sent<Provides[typeof TAKES_BODY]> }
	: typeof TAKES_BODY extends keyof Requires
		? { body: Sent<Requires[typeof TAKES_BODY]> }
		: {};

type Sent<Marker> = Marker extends [infer Input] ? Input : never;
