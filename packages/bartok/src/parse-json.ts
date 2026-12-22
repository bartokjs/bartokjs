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
		StandardSchema<any, any> | undefined,
	Types extends readonly string[] = readonly string[],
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
	contentTypes?: Types;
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
 * client: the schema's input type, or `unknown` without a schema, as each
 * of the content types that are accepted.
 *
 * A request's body can be read once, so one parser can run for a request.
 * Where a parser is used for many routes, a route checks its body with
 * `schema({ body })`, not with a parser of its own.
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
