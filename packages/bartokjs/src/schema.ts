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
 * Schema of any library that implements the Standard Schema specification
 * (https://standardschema.dev), such as Zod, Valibot, or ArkType.
 *
 * This type is the part of the specification's type that Bartok uses,
 * written out so that it requires no package. A schema of such a library is
 * assignable to it as it is.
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

/** Issue that a schema reports for a value. */
export interface SchemaIssue {
	readonly message: string;
	/** Location of the issue in the value, as keys from the outermost in. */
	readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
}

/**
 * Details of the `schemaMismatch` error of {@link schema}: the part of the
 * request that did not match its schema, and the schema's issues.
 */
export interface SchemaMismatch {
	/** Part of the request that did not match its schema. */
	input: "body" | "query" | "params";
	issues: readonly SchemaIssue[];
}

/**
 * Error that {@link schema} responds with: `schemaMismatch`, a 422. An error
 * map can define its response from the part that did not match and the
 * schema's issues.
 */
export type SchemaMismatchResponse = BuiltinErrors["schemaMismatch"];

/** Parts of a request that {@link schema} can validate. */
export interface SchemaSlots<
	Body extends StandardSchema<any, any> | undefined,
	Query extends StandardSchema<any, any> | undefined,
	Params extends StandardSchema<any, any> | undefined,
	Response extends ResponseSchemas | undefined = undefined,
> {
	/**
	 * Schema for `ctx.body`, which requires a body parser such as
	 * `parseJson()` before it. The schema's output replaces `ctx.body`.
	 */
	body?: Body;
	/**
	 * Schema for the query string. The schema validates the output of the
	 * route's query parser. By default, that output is the object of
	 * `parseQuery()`, with a string for a key that occurs once and an array
	 * for a key that occurs more than once. `queryParser()` sets another
	 * parser. The schema's output is in the context as `query`.
	 */
	query?: Query;
	/**
	 * Schema for `ctx.params`, the parameters of the route's pattern, which
	 * are all strings. The schema's output replaces `ctx.params`, so a schema
	 * can convert an id to a number. Only works for a single route, because
	 * only a route has parameters.
	 */
	params?: Params;
	/**
	 * Responses that the route's handler returns, by status: a schema for a
	 * JSON body, `true` for the status alone (with any body or none), or an
	 * object with the bodies by content type, the headers, and a description
	 * (`DeclaredResponse`). The types require the handler to return one of
	 * these responses (with the schema's input type as the body, and the
	 * declared content type), an error by name (`fail()`), or to decline.
	 * Nothing is validated at run time. The declaration is written to
	 * `routeResponses`, as `responses()` writes one.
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

/** Schemas that a route's input is validated with. */
export interface RouteSchemas {
	/**
	 * Schema that `schema({ body })` validates the body with, whatever its
	 * content type, after the body parser and the parser's own schema.
	 */
	body?: StandardSchema<any, any>;
	/**
	 * Content types that the route's body parser accepts, as its
	 * `contentTypes` lists them (`application/json`, `text/*`). Each has the
	 * schema that the parser validates a body of that type with, or
	 * `undefined` for a type that the parser does not validate.
	 */
	bodyTypes?: Record<string, StandardSchema<any, any> | undefined>;
	query?: StandardSchema<any, any>;
	params?: StandardSchema<any, any>;
}

/**
 * Route meta entry with the schemas that the route's input is validated
 * with. `schema()` and the body parsers write it, for tools that describe
 * an app. Validation does not read it, so setting it by hand validates
 * nothing.
 */
export const routeSchemas = defineMeta<RouteSchemas>({}, "schemas");

/**
 * Validates parts of the request against schemas, and replaces them in the
 * context with the schemas' outputs, with the schemas' types.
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
 * A part that does not match its schema gets the error `schemaMismatch`, an
 * empty 422 unless the app's error map defines its response. The error
 * map's entry receives the part that did not match and the schema's issues.
 */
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
