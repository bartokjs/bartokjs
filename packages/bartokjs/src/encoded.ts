import { bodyParser, type UnreadBody } from "./body-parser.ts";
import type { Codec } from "./client.ts";
import { contentTypeCheck } from "./content-type.ts";
import { fail, type BuiltinErrors } from "./errors.ts";
import type { Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";
import {
	BartokResponse,
	own,
	TYPED_RESPONSE,
	type TypedResponse,
	type TypedResponseOptions,
} from "./response.ts";
import {
	check,
	type SchemaMismatchResponse,
	type StandardSchema,
} from "./schema.ts";
import type { TakesBody } from "./takes.ts";

export interface ParseEncodedOptions<
	Schema extends StandardSchema<any, any> | undefined =
		| StandardSchema<any, any>
		| undefined,
> {
	/**
	 * Maximum body size, in bytes. A larger body gets a 413 response. The
	 * default is 1 MiB.
	 *
	 * `0` disables the parser's own limit. With `0`, only the limits of the
	 * platform or its adapter apply.
	 */
	maxSize?: number;
	/**
	 * Schema to validate the body with. `ctx.body` is the schema's output in
	 * place of the decoded body, with the schema's type. A body that does not
	 * match the schema gets a 422 response.
	 */
	schema?: Schema;
}

/**
 * Errors that {@link parseEncoded} responds with when it cannot read a
 * body: the codec cannot decode the body (400), the body is over the size
 * limit (413), or its content type is not the codec's (415). An error map
 * can define their responses.
 */
export type ParseEncodedError = BuiltinErrors[
	| "invalidBody"
	| "payloadTooLarge"
	| "unsupportedMediaType"];

const DEFAULT_MAX_SIZE = 1024 * 1024;

/**
 * Reads the request body with a codec and puts it in the context as
 * `body`. Works as `parseJson()` does, for another serialization format.
 *
 * ```ts
 * app.post("/events", parseEncoded(msgpack, NewEvent), (ctx) =>
 * 	encoded(msgpack, record(ctx.body)),
 * );
 * ```
 *
 * - The body is read with a size limit, and its content type must be the
 *   codec's.
 * - A request without a body results in `undefined`, whatever its content
 *   type, unless its method is `POST`.
 * - The body is `unknown`, unless a schema is given, as the second argument
 *   or as the option `schema`. With a schema, the body is validated, and
 *   `ctx.body` is the schema's output. A request without a body is
 *   validated too, as `undefined`.
 *
 * When it cannot read a body, it responds with the error `invalidBody`
 * (400, for anything that the codec throws), `payloadTooLarge` (413), or
 * `unsupportedMediaType` (415). A body that does not match the schema gets
 * the error `schemaMismatch` (422).
 *
 * The codec's output is used as it is. Dropping the keys that could cause
 * prototype pollution is the codec's job, as `parseJson()` does for JSON.
 *
 * For a typed client, the route's type has the body that the route
 * accepts: the schema's input type, or `unknown` without a schema, under
 * the codec's content type. The client requires the codec to send the body.
 *
 * To accept JSON as well, pass both parsers to `parseBody()`.
 */
export function parseEncoded<
	Type extends string,
	Schema extends StandardSchema<any, any>,
>(
	codec: Codec<Type>,
	schema: Schema,
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<Record<Type, SchemaInput<Schema>>>,
	UnreadBody,
	ParseEncodedError | SchemaMismatchResponse
>;
export function parseEncoded<
	Type extends string,
	Schema extends StandardSchema<any, any>,
>(
	codec: Codec<Type>,
	options: ParseEncodedOptions<Schema> & { schema: Schema },
): Chain<
	{ body: SchemaOutput<Schema> } & TakesBody<Record<Type, SchemaInput<Schema>>>,
	UnreadBody,
	ParseEncodedError | SchemaMismatchResponse
>;
export function parseEncoded<Type extends string>(
	codec: Codec<Type>,
	options?: ParseEncodedOptions<undefined>,
): Chain<
	{ body: unknown } & TakesBody<Record<Type, unknown>>,
	UnreadBody,
	ParseEncodedError
>;
export function parseEncoded(
	codec: Codec,
	given: ParseEncodedOptions | StandardSchema<any, any> = {},
): Chain<any, UnreadBody, any> {
	if (!codec.decode) {
		throw new TypeError(
			`parseEncoded() requires a codec that can decode: the codec for ${codec.contentType} has no decode()`,
		);
	}

	const options: ParseEncodedOptions =
		"~standard" in given ? { schema: given } : given;
	const { maxSize = DEFAULT_MAX_SIZE, schema } = options;

	const contentTypes: readonly string[] = [codec.contentType];
	const accepts = contentTypeCheck(contentTypes);

	const checked = (ctx: BaseContext, value: unknown): unknown =>
		schema ? check(ctx, "body", schema, value) : value;

	const parse = (
		ctx: BaseContext,
		bytes: Uint8Array,
		accepted: readonly string[],
	): unknown => {
		const request = ctx.request;
		if (bytes.length === 0 && request.method !== "POST") {
			return checked(ctx, undefined);
		}

		if (!accepts(request.headers.get("content-type"))) {
			return fail(ctx, "unsupportedMediaType", 415, { accepted });
		}

		let value: unknown;
		try {
			value = codec.decode!(bytes);
		} catch {
			return fail(ctx, "invalidBody", 400, {
				contentType: codec.contentType,
			});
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
		let bytes;
		try {
			bytes = ctx.request.bytes(maxSize);
		} catch (error) {
			// What a request throws, before it reads anything, when its body
			// was read already.
			if (error instanceof TypeError) {
				throw new TypeError(
					"parseEncoded() cannot read the body of this request, because it was read already. A body can be read once, so one body parser can run for a route.",
					{ cause: error },
				);
			}
			return failed(ctx, error);
		}

		return bytes instanceof Uint8Array
			? parse(ctx, bytes, accepted)
			: bytes.then(
					(value) => parse(ctx, value, accepted),
					(error: unknown) => failed(ctx, error),
				);
	};

	return bodyParser(read, {
		contentTypes,
		accepts,
		schema,
		wraps: false,
		failsWith: {
			unsupportedMediaType: 415,
			invalidBody: 400,
			payloadTooLarge: 413,
		},
	});
}

type SchemaOutput<Schema> =
	Schema extends StandardSchema<any, infer Output> ? Output : never;

type SchemaInput<Schema> =
	Schema extends StandardSchema<infer Input, any> ? Input : never;

/**
 * A response whose body a codec encodes. It is a typed response and a
 * serialized response in one object. `serialize()` sets its body and
 * returns the same object.
 */
export class EncodedResponse<
	Body,
	const Status extends number = 200,
	ContentType extends string = string,
>
	extends BartokResponse<Status>
	implements TypedResponse<Body, Status, ContentType, Body>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly "~clientBody"?: Body;
	declare contentType: ContentType;

	typedBody: Body;
	codec: Codec<ContentType>;

	constructor(
		codec: Codec<ContentType>,
		body: Body,
		options?: TypedResponseOptions<Status>,
	) {
		if (!codec.encode) {
			throw new TypeError(
				`encoded() requires a codec that can encode: the codec for ${codec.contentType} has no encode()`,
			);
		}

		super(null, options);
		this.typedBody = body;
		this.codec = codec;
		this.contentType = own(
			this,
			codec.contentType,
			options?.headers !== undefined,
		);
	}

	serialize(): this {
		this.body = this.codec.encode!(this.typedBody);
		return this;
	}
}

/**
 * Creates a typed response whose body a codec encodes, with the codec's
 * content type. Works as `json()` does, for another serialization format.
 *
 * ```ts
 * app.get("/events/{id}", (ctx) => encoded(msgpack, find(ctx.params.id)));
 * ```
 *
 * For a typed client, the body has the given value's type, unchanged.
 * Bartok cannot know how a codec's format changes a value, as JSON turns a
 * `Date` into a string. The client requires the codec to read the body.
 */
export function encoded<
	Body,
	const Status extends number = 200,
	ContentType extends string = string,
>(
	codec: Codec<ContentType>,
	body: Body,
	options?: TypedResponseOptions<Status>,
): TypedResponse<Body, NoInfer<Status>, ContentType, Body> {
	return new EncodedResponse(codec, body, options);
}
