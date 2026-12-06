import { contentTypeCheck } from "./content-type.ts";
import { fail, type BuiltinErrors } from "./errors.ts";
import { compose, type Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";
import {
	check,
	routeSchemas,
	type SchemaMismatchResponse,
	type StandardSchema,
} from "./schema.ts";
import type { TakesBody } from "./takes.ts";

export interface ParseJsonOptions<
	Schema extends StandardSchema<any, any> | undefined =
		StandardSchema<any, any> | undefined,
> {
	/**
	 * The largest body to accept, in bytes. A larger one is answered with a
	 * 413. The default is 1 MiB.
	 *
	 * `0` is no limit of the parser's own. What the platform or its adapter
	 * lets through is then all that holds a body back.
	 */
	maxSize?: number;
	/**
	 * The content types to accept, without parameters and in lower case.
	 * Another one is answered with a 415. The default is `application/json`
	 * alone.
	 *
	 * `text/*` is every subtype of `text`, and `*` is anything, also a
	 * request that does not say what it sends.
	 */
	contentTypes?: readonly string[];
	/**
	 * A schema to check the body against. What the schema gives back is put
	 * in the context in place of what was parsed, with the schema's type. A
	 * body that does not fit is answered with a 422.
	 */
	schema?: Schema;
}

/**
 * What {@link parseJson} answers with when it cannot give a body: the body is
 * not JSON (400), it is over the limit (413), or its content type is not
 * one that is accepted (415). An error map can say what these look like.
 */
export type ParseJsonError = BuiltinErrors[
	"invalidJson" | "payloadTooLarge" | "unsupportedMediaType"];

/**
 * What a body parser needs to find: a request, and no `body` in the context
 * yet.
 *
 * A body can be read once. A second parser for the same request (one for
 * many routes, and another on one of them) cannot work, and this makes it a
 * type error where it is written. The types cannot see everything, a body
 * read by hand for one, so the parser also says so when it runs.
 */
export type UnreadBody = BaseContext & { body?: undefined };

const DEFAULT_MAX_SIZE = 1024 * 1024;
const DEFAULT_CONTENT_TYPES: readonly string[] = ["application/json"];

/**
 * Reads the request body as JSON and puts it in the context as `body`.
 *
 * - The body is read with a size limit, and its content type is checked.
 *   Checking the type keeps a form on another site from posting a body here:
 *   a form cannot send `application/json`.
 * - Keys that could change an object's prototype (`__proto__`, and a
 *   `constructor` that has a `prototype`) are dropped.
 * - A request without a body gives `undefined`, whatever its content type,
 *   unless its method is `POST`: a `POST` always has to say that it sends
 *   JSON.
 *
 * What comes out is `unknown`, unless a schema is given, as the only
 * argument or as the option `schema`. Then the body is checked against it,
 * and what comes out is what the schema gives back:
 *
 * ```ts
 * app.post("/users", parseJson(NewUser), (ctx) => json(create(ctx.body)));
 * app.post("/users", parseJson({ schema: NewUser, maxSize: 4096 }), ...);
 * ```
 *
 * A request without a body is checked too, as `undefined`, so the schema
 * says whether a body can be left out.
 *
 * When it cannot give a body, it answers with the errors `invalidJson`
 * (400), `payloadTooLarge` (413) or `unsupportedMediaType` (415), and for
 * a body that does not fit its schema with `schemaMismatch` (422).
 *
 * A route with this parser has what it takes in its type, for a typed
 * client: the schema's input type, or `unknown` without a schema.
 *
 * A request's body can be read once, so one parser can run for a request.
 * Where a parser is used for many routes, a route checks its body with
 * `schema({ body })`, not with a parser of its own.
 */
export function parseJson<Schema extends StandardSchema<any, any>>(
	schema: Schema,
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<SchemaInput<Schema>>,
	UnreadBody,
	ParseJsonError | SchemaMismatchResponse
>;
export function parseJson<Schema extends StandardSchema<any, any>>(
	options: ParseJsonOptions<Schema> & { schema: Schema },
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<SchemaInput<Schema>>,
	UnreadBody,
	ParseJsonError | SchemaMismatchResponse
>;
export function parseJson(
	options?: ParseJsonOptions<undefined>,
): Chain<{ body: unknown } & TakesBody<unknown>, UnreadBody, ParseJsonError>;
export function parseJson(
	given: ParseJsonOptions | StandardSchema<any, any> = {},
): Chain<{ body: unknown }, UnreadBody, any> {
	const options: ParseJsonOptions =
		"~standard" in given ? { schema: given } : given;
	const {
		maxSize = DEFAULT_MAX_SIZE,
		contentTypes = DEFAULT_CONTENT_TYPES,
		schema,
	} = options;

	const accepts = contentTypeCheck(contentTypes);

	const checked = (ctx: BaseContext, value: unknown): unknown =>
		schema ? check(ctx, "body", schema, value) : value;

	const parse = (ctx: BaseContext, text: string): unknown => {
		const request = ctx.request;
		if (text === "" && request.method !== "POST") {
			return checked(ctx, undefined);
		}

		if (!accepts(request.headers.get("content-type"))) {
			return fail(ctx, "unsupportedMediaType", 415, { accepted: contentTypes });
		}

		let value: unknown;
		try {
			// The reviver is called for every key and value, which makes
			// parsing three to four times slower. It is only needed for a text
			// that has one of the two keys in it, which one look tells.
			value = UNSAFE_KEY.test(text)
				? JSON.parse(text, dropUnsafe)
				: JSON.parse(text);
		} catch {
			return fail(ctx, "invalidJson", 400);
		}

		return checked(ctx, value);
	};

	const failed = (ctx: BaseContext, error: unknown) => {
		// What a request throws for a body over the limit.
		if (error instanceof RangeError) {
			return fail(ctx, "payloadTooLarge", 413, { maxSize });
		}
		throw error;
	};

	// What the body is checked with is part of what is known of the route.
	const chain = schema
		? compose().meta(routeSchemas, (current) => ({ ...current, body: schema }))
		: compose();

	return chain.derive("body", (ctx) => {
		// The body may be at hand already, and then nothing here is
		// asynchronous.
		let text;
		try {
			text = ctx.request.text(maxSize);
		} catch (error) {
			// What a request throws, before it reads anything, when its body
			// was read already.
			if (error instanceof TypeError) {
				throw new TypeError(
					"parseJson() cannot read the body of this request, because it was read already. A body can be read once. If another body parser runs for this route too, drop this one and check the body with schema({ body }).",
					{ cause: error },
				);
			}
			return failed(ctx, error);
		}

		return typeof text === "string"
			? parse(ctx, text)
			: text.then(
					(value) => parse(ctx, value),
					(error: unknown) => failed(ctx, error),
				);
		// The value is `unknown`, which swallows the responses in the type
		// that is inferred, so the types are written out, in the overloads.
	}) as Chain<{ body: unknown }, UnreadBody, any>;
}

type SchemaOutput<Schema> =
	Schema extends StandardSchema<any, infer Output> ? Output : never;

type SchemaInput<Schema> =
	Schema extends StandardSchema<infer Input, any> ? Input : never;

// `"__proto__":` or `"constructor":` anywhere in a JSON text, also with
// letters written as `\u` escapes, the only escapes that can spell a
// letter or an underscore. A text without a match has neither key. A match
// can be a false alarm (the words inside a string), which costs time alone.
const UNSAFE_KEY =
	/"(?:(?:_|\\u005[Ff]){2}(?:p|\\u0070)(?:r|\\u0072)(?:o|\\u006[Ff])(?:t|\\u0074)(?:o|\\u006[Ff])(?:_|\\u005[Ff]){2}|(?:c|\\u0063)(?:o|\\u006[Ff])(?:n|\\u006[Ee])(?:s|\\u0073)(?:t|\\u0074)(?:r|\\u0072)(?:u|\\u0075)(?:c|\\u0063)(?:t|\\u0074)(?:o|\\u006[Ff])(?:r|\\u0072))"\s*:/;

function dropUnsafe(key: string, value: unknown): unknown {
	if (key === "__proto__") return undefined;
	if (
		key === "constructor" &&
		value !== null &&
		typeof value === "object" &&
		"prototype" in value
	) {
		return undefined;
	}

	return value;
}
