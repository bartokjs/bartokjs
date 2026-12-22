import { defineMeta } from "./composer.ts";
import {
	declaring,
	failingWith,
	routeErrors,
	routeResponses,
	type AnsweredBy,
	type Declares,
	type ResponseSchemas,
} from "./declared.ts";
import { fail, type BuiltinErrors, type ErrorResponse } from "./errors.ts";
import { chain, type Chain } from "./http.ts";
import { queryOf } from "./query.ts";
import type { BaseContext } from "./request.ts";
import type { Answers, ChecksBody, TakesQuery } from "./takes.ts";

/**
 * A schema of any library that follows the Standard Schema specification
 * (https://standardschema.dev), such as Zod, Valibot or ArkType.
 *
 * This is the part of the specification's type that is used here, written
 * out so that it needs no package. A schema of such a library fits it as it
 * is.
 */
export interface StandardSchema<Input = unknown, Output = Input> {
	readonly "~standard": {
		readonly version: 1;
		readonly vendor: string;
		readonly validate: (
			value: unknown,
		) => SchemaResult<Output> | Promise<SchemaResult<Output>>;
		readonly types?: { readonly input: Input; readonly output: Output };
	};
}

type SchemaResult<Output> =
	| { readonly value: Output; readonly issues?: undefined }
	| { readonly issues: readonly SchemaIssue[] };

/** One thing that a schema found wrong. */
export interface SchemaIssue {
	readonly message: string;
	/** Where in the value, as keys from the outside in. */
	readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
}

/** What a request's part did not fit, as {@link schema} answers it. */
export interface SchemaMismatch {
	/** The part of the request that did not fit. */
	input: "body" | "query" | "params";
	issues: readonly SchemaIssue[];
}

/**
 * What {@link schema} answers with: the error `schemaMismatch`, a 422. An
 * error map can say what it looks like, from which part did not fit and
 * what the schema found.
 */
export type SchemaMismatchResponse = BuiltinErrors["schemaMismatch"];

/** The parts of a request that {@link schema} can check. */
export interface SchemaSlots<
	Body extends StandardSchema<any, any> | undefined,
	Query extends StandardSchema<any, any> | undefined,
	Params extends StandardSchema<any, any> | undefined,
	Response extends ResponseSchemas | undefined = undefined,
> {
	/**
	 * For `ctx.body`, which a body parser such as `parseJson` has to provide
	 * first. The checked value replaces it.
	 */
	body?: Body;
	/**
	 * For the query string. The schema is given what the query parser of
	 * the route makes of it: by default the object of `parseQuery`, with a
	 * string for a key that comes once and an array for one that comes more
	 * than once. `queryParser()` names another parser. The result is put in
	 * the context as `query`.
	 */
	query?: Query;
	/**
	 * For `ctx.params`, the parameters of the route's pattern, which are all
	 * strings. The checked value replaces them, so a schema can turn an id
	 * into a number. Only for a single route, since only a route has
	 * parameters.
	 */
	params?: Params;
	/**
	 * For what the route's handler returns, by status: a schema for a body
	 * of JSON, `true` for the status alone, with any body or none, or an
	 * object with the bodies by content type, the headers and a description
	 * (`DeclaredResponse`). The handler is held to it by the types, with the
	 * body as the schema takes it (its input type) and the content type,
	 * and has to return one of these, an error by name (`fail()`), or
	 * decline.
	 * Nothing is checked when the program runs. The declaration is written
	 * to `routeResponses`, as `responses()` writes one.
	 */
	response?: Response;
}

// What a slot adds to the context: the schema's output under the slot's key.
type Adds<S, Key extends string> =
	S extends StandardSchema<any, infer Output> ? { [K in Key]: Output } : {};

// What a schema for the body says a client has to send: its input type, as
// whatever the parser before it takes.
type Takes<S> =
	S extends StandardSchema<infer Input, any> ? ChecksBody<Input> : {};

// And one for the query: its input type too, for the typed client.
type TakesAsQuery<S> =
	S extends StandardSchema<infer Input, any> ? TakesQuery<Input> : {};

// What a schema for the responses says: what the handler may return, to
// the type of the context, and the statuses, among the responses. An error
// by name is not the handler's own response: what the route answers with
// then is the error map's to say, and to declare.
type Says<R> = R extends ResponseSchemas
	? Answers<AnsweredBy<R> | ErrorResponse<string, number, any>>
	: {};
type Said<R> = R extends ResponseSchemas ? Declares<keyof R & number> : never;

// A chain without a schema for any part of the request refuses nothing.
type Refuses<Body, Query, Params> = [Body, Query, Params] extends [
	undefined,
	undefined,
	undefined,
]
	? never
	: SchemaMismatchResponse;

// What a slot needs to find in the context.
type Needs<S, Required> = S extends StandardSchema<any, any> ? Required : {};

/**
 * Checks parts of the request against schemas, and replaces them in the
 * context by what the schemas give back, with the schemas' types.
 *
 * ```ts
 * app.post(
 * 	"/users/{id}/posts",
 * 	parseJson(),
 * 	schema({ params: z.object({ id: z.coerce.number() }), body: NewPost }),
 * 	(ctx) => json(createPost(ctx.params.id, ctx.body)),
 * );
 * ```
 *
 * A part that does not fit is answered with the error `schemaMismatch`: a
 * 422 without a body, unless the app's error map says what to answer. The
 * entry there is given which part did not fit and what the schema found.
 */
/** The schemas that the input of a route is checked with. */
export interface RouteSchemas {
	/**
	 * What `schema({ body })` checks the body with, whatever its content
	 * type, after the parser and what that checked it with.
	 */
	body?: StandardSchema<any, any>;
	/**
	 * The content types that the route's body parser takes, as its
	 * `contentTypes` has them (`application/json`, `text/*`), each with the
	 * schema that the parser checks a body of that type with: `undefined`
	 * for a type that it does not check.
	 */
	bodyTypes?: Record<string, StandardSchema<any, any> | undefined>;
	query?: StandardSchema<any, any>;
	params?: StandardSchema<any, any>;
}

/**
 * The entry of a route's meta that has the schemas its input is checked
 * with. `schema()` and the body parsers write it, for tools that describe
 * an app. Nothing reads it to decide what to check: setting it by hand
 * checks nothing.
 */
export const routeSchemas = defineMeta<RouteSchemas>({}, "schemas");

export function schema<
	Body extends StandardSchema<any, any> | undefined = undefined,
	Query extends StandardSchema<any, any> | undefined = undefined,
	Params extends StandardSchema<any, any> | undefined = undefined,
	const Response extends ResponseSchemas | undefined = undefined,
>(
	slots: SchemaSlots<Body, Query, Params, Response>,
): Chain<
	Adds<Body, "body"> &
		Takes<Body> &
		Adds<Query, "query"> &
		TakesAsQuery<Query> &
		Adds<Params, "params"> &
		Says<Response>,
	Needs<Body, { body: unknown }> &
		Needs<Query, BaseContext> &
		Needs<Params, { params: Record<string, string> }>,
	Refuses<Body, Query, Params> | Said<Response>
> {
	// The checks are written as plain derives. Their types are those of the
	// signature above, which a chain built in a loop could not have.
	let built: any = chain();

	if (slots.params) {
		const validator = slots.params;
		built = built.derive("params", (ctx: any) =>
			check(ctx, "params", validator, ctx.params),
		);
	}

	if (slots.query) {
		const validator = slots.query;
		built = built.derive("query", (ctx: BaseContext) =>
			check(ctx, "query", validator, queryOf(ctx)),
		);
	}

	if (slots.body) {
		const validator = slots.body;
		built = built.derive("body", (ctx: any) =>
			check(ctx, "body", validator, ctx.body),
		);
	}

	if (slots.response)
		built = built.meta(routeResponses, declaring(slots.response));

	if (slots.params || slots.query || slots.body)
		built = built.meta(routeErrors, failingWith({ schemaMismatch: 422 }));

	// A slot that is not given leaves what another schema() has said.
	return built.meta(routeSchemas, (current: RouteSchemas) => {
		const next = { ...current };
		if (slots.body) next.body = slots.body;
		if (slots.query) next.query = slots.query;
		if (slots.params) next.params = slots.params;
		return next;
	});
}

// The schema's output, or the error. Stays synchronous when the schema does.
// Exported for the body parsers, which can check what they parsed.
export function check(
	ctx: object,
	input: SchemaMismatch["input"],
	validator: StandardSchema<any, any>,
	value: unknown,
): unknown {
	const result = validator["~standard"].validate(value);
	// Whatever has a `then` is waited for, as in the run.
	return typeof (result as { then?: unknown }).then === "function"
		? Promise.resolve(result).then((resolved) => settle(ctx, input, resolved))
		: settle(ctx, input, result as Awaited<typeof result>);
}

function settle(
	ctx: object,
	input: SchemaMismatch["input"],
	result: SchemaResult<unknown>,
): unknown {
	if (result.issues) {
		return fail(ctx, "schemaMismatch", 422, { input, issues: result.issues });
	}

	return result.value;
}
