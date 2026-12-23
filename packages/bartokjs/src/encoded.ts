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
	 * A schema to check the body against. What the schema gives back is put
	 * in the context in place of what was read, with the schema's type. A
	 * body that does not fit is answered with a 422.
	 */
	schema?: Schema;
}

/**
 * What {@link parseEncoded} answers with when it cannot give a body: the
 * body is not what the codec reads (400), it is over the limit (413), or
 * its content type is not the codec's (415). An error map can say what
 * these look like.
 */
export type ParseEncodedError = BuiltinErrors[
	"invalidBody" | "payloadTooLarge" | "unsupportedMediaType"];

const DEFAULT_MAX_SIZE = 1024 * 1024;

/**
 * Reads the request body with a codec and puts it in the context as
 * `body`: what `parseJson` does, for another notation.
 *
 * ```ts
 * app.post("/events", parseEncoded(msgpack, NewEvent), (ctx) =>
 * 	encoded(msgpack, record(ctx.body)),
 * );
 * ```
 *
 * - The body is read with a size limit, and its content type has to be the
 *   codec's.
 * - A request without a body gives `undefined`, whatever its content type,
 *   unless its method is `POST`.
 * - What comes out is `unknown`, unless a schema is given, as the second
 *   argument or as the option `schema`. Then the body is checked against
 *   it, and what comes out is what the schema gives back. A request without
 *   a body is checked too, as `undefined`.
 *
 * When it cannot give a body, it answers with the errors `invalidBody`
 * (400, for whatever the codec throws), `payloadTooLarge` (413) or
 * `unsupportedMediaType` (415), and for a body that does not fit its schema
 * with `schemaMismatch` (422).
 *
 * What the codec gives is taken as it is: keys that could change an
 * object's prototype are a codec's own to leave out, as `parseJson` does
 * for JSON.
 *
 * A route with this parser has what it takes in its type, for a typed
 * client: the schema's input type, or `unknown` without a schema, as the
 * codec's content type. The client has to be given the codec to send it.
 *
 * To take JSON as well, give both parsers to `parseBody()`.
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
 * A response whose body is written by a codec. It is typed and serialized
 * in one object: `serialize()` fills in its own body and returns itself.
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
	declare readonly $clientBody?: Body;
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
 * Creates a response whose body a codec writes, with the codec's content
 * type: what `json` is for JSON.
 *
 * ```ts
 * app.get("/events/{id}", (ctx) => encoded(msgpack, find(ctx.params.id)));
 * ```
 *
 * For a typed client the body has the type that it is given with, as it
 * is: what a notation does to a value (JSON makes a string of a `Date`) is
 * not known of a codec. The client has to be given the codec to read it.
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
