import type { BaseContext } from "./request.ts";
import {
	compose,
	JsonResponse,
	type Chain,
	type JsonRoundtrip,
	type TypedResponse,
} from "./response.ts";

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

/** The 422 response of {@link schema}. */
export type SchemaMismatchResponse = TypedResponse<
	SchemaMismatch,
	422,
	"application/json",
	JsonRoundtrip<SchemaMismatch>
>;

/** The parts of a request that {@link schema} can check. */
export interface SchemaSlots<
	Body extends StandardSchema<any, any> | undefined,
	Query extends StandardSchema<any, any> | undefined,
	Params extends StandardSchema<any, any> | undefined,
> {
	/**
	 * For `ctx.body`, which a body parser such as `parseJson` has to provide
	 * first. The checked value replaces it.
	 */
	body?: Body;
	/**
	 * For the query string. The schema is given the raw string with its
	 * leading `?` (or the empty string) and does the parsing itself. The
	 * result is put in the context as `query`.
	 */
	query?: Query;
	/**
	 * For `ctx.params`, the parameters of the route's pattern, which are all
	 * strings. The checked value replaces them, so a schema can turn an id
	 * into a number. Only for a single route, since only a route has
	 * parameters.
	 */
	params?: Params;
}

// What a slot adds to the context: the schema's output under the slot's key.
type Adds<S, Key extends string> =
	S extends StandardSchema<any, infer Output> ? { [K in Key]: Output } : {};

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
 * A part that does not fit is answered with a 422 that says which part and
 * lists what the schema found.
 */
export function schema<
	Body extends StandardSchema<any, any> | undefined = undefined,
	Query extends StandardSchema<any, any> | undefined = undefined,
	Params extends StandardSchema<any, any> | undefined = undefined,
>(
	slots: SchemaSlots<Body, Query, Params>,
): Chain<
	Adds<Body, "body"> & Adds<Query, "query"> & Adds<Params, "params">,
	Needs<Body, { body: unknown }> &
		Needs<Query, BaseContext> &
		Needs<Params, { params: Record<string, string> }>,
	SchemaMismatchResponse
> {
	// The checks are written as plain derives. Their types are those of the
	// signature above, which a chain built in a loop could not have.
	let chain: any = compose();

	if (slots.params) {
		const validator = slots.params;
		chain = chain.derive("params", (ctx: any) =>
			check("params", validator, ctx.params),
		);
	}

	if (slots.query) {
		const validator = slots.query;
		chain = chain.derive("query", (ctx: BaseContext) =>
			check("query", validator, ctx.request.queryString),
		);
	}

	if (slots.body) {
		const validator = slots.body;
		chain = chain.derive("body", (ctx: any) =>
			check("body", validator, ctx.body),
		);
	}

	return chain;
}

// The schema's output, or the 422. Stays synchronous when the schema does.
function check(
	input: SchemaMismatch["input"],
	validator: StandardSchema<any, any>,
	value: unknown,
): unknown {
	const result = validator["~standard"].validate(value);
	return result instanceof Promise
		? result.then((resolved) => settle(input, resolved))
		: settle(input, result);
}

function settle(
	input: SchemaMismatch["input"],
	result: SchemaResult<unknown>,
): unknown {
	if (result.issues) {
		return new JsonResponse<SchemaMismatch, 422>(
			{ input, issues: result.issues },
			{ status: 422 },
		);
	}

	return result.value;
}
