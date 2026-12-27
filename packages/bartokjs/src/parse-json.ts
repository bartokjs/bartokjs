import { bodyParser, type UnreadBody } from "./body-parser.ts";
import { contentTypeCheck } from "./content-type.ts";
import { fail, type BuiltinErrors } from "./errors.ts";
import type { Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";
import {
	check,
	type SchemaMismatchResponse,
	type StandardSchema,
} from "./schema.ts";
import type { TakesBody } from "./takes.ts";

export type { UnreadBody } from "./body-parser.ts";

export interface ParseJsonOptions<
	Schema extends StandardSchema<any, any> | undefined =
		| StandardSchema<any, any>
		| undefined,
	Types extends readonly string[] = readonly string[],
> {
	/**
	 * Maximum body size, in bytes. A larger body gets a 413. The default is
	 * 1 MiB.
	 *
	 * With `0`, the parser has no limit of its own, and only the limits of
	 * the platform and its adapter apply.
	 */
	maxSize?: number;
	/**
	 * Content types to accept, without parameters and in lower case. A
	 * request with another content type gets a 415. The default is
	 * `application/json` alone.
	 *
	 * `text/*` matches every subtype of `text`. `*` matches any content type,
	 * including a request without a `Content-Type` header.
	 */
	contentTypes?: Types;
	/**
	 * Schema to validate the body against. The schema's output replaces the
	 * parsed body in the context, with the schema's type. A body that does
	 * not match the schema gets a 422.
	 */
	schema?: Schema;
}

/**
 * Errors that {@link parseJson} responds with when it cannot read a body: the
 * body is not valid JSON (400), it exceeds the size limit (413), or its
 * content type is not accepted (415). An error map can define their
 * responses.
 */
export type ParseJsonError = BuiltinErrors[
	| "invalidJson"
	| "payloadTooLarge"
	| "unsupportedMediaType"];

const DEFAULT_MAX_SIZE = 1024 * 1024;
const DEFAULT_CONTENT_TYPES: readonly string[] = ["application/json"];

/**
 * Reads the request body as JSON and puts it in the context as `body`.
 *
 * - The body is read with a size limit, and its content type is checked.
 *   The content type check keeps forms on other sites from posting a body
 *   here, because a form cannot send `application/json`.
 * - Keys that could cause prototype pollution (`__proto__`, and a
 *   `constructor` that has a `prototype`) are dropped.
 * - A request without a body results in `undefined`, whatever its content
 *   type, unless its method is `POST`. A `POST` must always declare that it
 *   sends JSON.
 *
 * By default, `ctx.body` is `unknown`. With a schema, as the only argument
 * or as the `schema` option, the body is validated against the schema, and
 * `ctx.body` is the schema's output:
 *
 * ```ts
 * app.post("/users", parseJson(NewUser), (ctx) => json(create(ctx.body)));
 * app.post("/users", parseJson({ schema: NewUser, maxSize: 4096 }), ...);
 * ```
 *
 * A request without a body is validated too, as `undefined`, so the schema
 * determines whether the body is optional.
 *
 * When `parseJson()` cannot read a body, it responds with the errors
 * `invalidJson` (400), `payloadTooLarge` (413), or `unsupportedMediaType`
 * (415). A body that does not match the schema gets `schemaMismatch` (422).
 *
 * The route's type has the body that the route accepts, for the typed
 * client: the schema's input type, or `unknown` without a schema, for each
 * accepted content type.
 *
 * A request's body can only be read once, so only one body parser can run
 * for a request. When a parser is used for many routes, a route validates
 * its body with `schema({ body })`, not with a parser of its own.
 */
export function parseJson<Schema extends StandardSchema<any, any>>(
	schema: Schema,
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<{
		"application/json": SchemaInput<Schema>;
	}>,
	UnreadBody,
	ParseJsonError | SchemaMismatchResponse
>;
export function parseJson<
	Schema extends StandardSchema<any, any>,
	const Types extends readonly string[] = readonly ["application/json"],
>(
	options: ParseJsonOptions<Schema, Types> & { schema: Schema },
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<
		Record<Types[number], SchemaInput<Schema>>
	>,
	UnreadBody,
	ParseJsonError | SchemaMismatchResponse
>;
export function parseJson<
	const Types extends readonly string[] = readonly ["application/json"],
>(
	options?: ParseJsonOptions<undefined, Types>,
): Chain<
	{ body: unknown } & TakesBody<Record<Types[number], unknown>>,
	UnreadBody,
	ParseJsonError
>;
export function parseJson(
	given: ParseJsonOptions | StandardSchema<any, any> = {},
): Chain<any, UnreadBody, any> {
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

	const parse = (
		ctx: BaseContext,
		text: string,
		accepted: readonly string[],
	): unknown => {
		const request = ctx.request;
		if (text === "" && request.method !== "POST") {
			return checked(ctx, undefined);
		}

		if (!accepts(request.headers.get("content-type"))) {
			return fail(ctx, "unsupportedMediaType", 415, { accepted });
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

	// What a 415 names is given by `parseBody()`, which has other parsers
	// beside this one.
	const read = (ctx: BaseContext, accepted = contentTypes): unknown => {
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
			? parse(ctx, text, accepted)
			: text.then(
					(value) => parse(ctx, value, accepted),
					(error: unknown) => failed(ctx, error),
				);
	};

	// The value is `unknown`, which swallows the responses in the type that
	// is inferred, so the types are written out, in the overloads.
	return bodyParser(read, {
		contentTypes,
		accepts,
		schema,
		wraps: false,
		failsWith: {
			unsupportedMediaType: 415,
			invalidJson: 400,
			payloadTooLarge: 413,
		},
	});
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
