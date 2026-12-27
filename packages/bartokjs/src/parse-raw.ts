import { bodyParser, type UnreadBody } from "./body-parser.ts";
import { contentTypeCheck } from "./content-type.ts";
import { fail, type BuiltinErrors } from "./errors.ts";
import type { Chain } from "./http.ts";
import type { Awaitable } from "./composer.ts";
import type { BaseContext } from "./request.ts";
import type { SentBytes, TakesBody } from "./takes.ts";

export interface ParseTextOptions<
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
	 * `text/plain` alone.
	 *
	 * `text/*` matches every subtype of `text`. `*` matches any content type,
	 * including a request without a `Content-Type` header.
	 */
	contentTypes?: Types;
}

export interface ParseBytesOptions<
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
	 * `application/octet-stream` alone.
	 *
	 * `image/*` matches every subtype of `image`. `*` matches any content
	 * type, including a request without a `Content-Type` header.
	 */
	contentTypes?: Types;
}

/**
 * Errors that {@link parseText} responds with when it cannot read a body: the
 * body exceeds the size limit (413), or its content type is not accepted
 * (415). An error map can define their responses.
 */
export type ParseTextError = BuiltinErrors[
	| "payloadTooLarge"
	| "unsupportedMediaType"];

/**
 * Errors that {@link parseBytes} responds with when it cannot read a body: the
 * body exceeds the size limit (413), or its content type is not accepted
 * (415). An error map can define their responses.
 */
export type ParseBytesError = BuiltinErrors[
	| "payloadTooLarge"
	| "unsupportedMediaType"];

const DEFAULT_MAX_SIZE = 1024 * 1024;

/**
 * Reads the request body as text and puts it in the context as `body`, a
 * string.
 *
 * - The body is read with a size limit, and its content type is checked.
 * - The body is decoded as UTF-8, whatever `charset` its content type
 *   names. Invalid UTF-8 bytes become U+FFFD, and a byte order mark is
 *   removed.
 * - A request without a body results in `""`, whatever its content type,
 *   unless its method is `POST`. A `POST` must always have an accepted
 *   content type.
 *
 * ```ts
 * app.post("/notes", parseText(), (ctx) => json(save(ctx.body)));
 * ```
 *
 * `parseText()` also reads a body as it was sent, for a check that must run
 * before the body is parsed, such as a webhook's signature:
 *
 * ```ts
 * app.post(
 * 	"/webhook",
 * 	parseText({ contentTypes: ["application/json"] }),
 * 	(ctx) => {
 * 		if (!signed(ctx.body, ctx.request.headers.get("x-signature"))) {
 * 			return empty({ status: 401 });
 * 		}
 * 		const event = JSON.parse(ctx.body);
 * 		// ...
 * 	},
 * );
 * ```
 *
 * When `parseText()` cannot read a body, it responds with the errors
 * `payloadTooLarge` (413) or `unsupportedMediaType` (415).
 *
 * Unlike the check of `parseJson()`, the content type check does not keep
 * forms on other sites from posting here, because a form can send
 * `text/plain`.
 *
 * The route's type has the body that the route accepts, for the typed
 * client: a string or bytes, for each accepted content type. For
 * `application/json`, the body must be bytes (a `Blob`, or the output of a
 * `TextEncoder`), because the client serializes a string of that type as
 * JSON, with quotes around it.
 *
 * A request's body can only be read once, so only one body parser can run
 * for a request.
 */
export function parseText<
	const Types extends readonly string[] = readonly ["text/plain"],
>(
	options: ParseTextOptions<Types> = {},
): Chain<
	{ body: string } & TakesBody<{ [Type in Types[number]]: SentText<Type> }>,
	UnreadBody,
	ParseTextError
> {
	return parser(
		"parseText",
		(ctx, maxSize) => ctx.request.text(maxSize),
		options.maxSize,
		options.contentTypes ?? DEFAULT_TEXT_TYPES,
	);
}

// What a typed client sends to a route that reads a text. A string that
// is named JSON is a value to the client, which it writes as JSON: a text
// that is JSON already is sent as bytes.
type SentText<Type> = Type extends "application/json"
	? SentBytes
	: string | SentBytes;

const DEFAULT_TEXT_TYPES: readonly string[] = ["text/plain"];

/**
 * Reads the request body into memory and puts it in the context as `body`,
 * a `Uint8Array`.
 *
 * - The body is read with a size limit, and its content type is checked.
 * - A request without a body results in an empty array, whatever its
 *   content type, unless its method is `POST`. A `POST` must always have an
 *   accepted content type.
 *
 * ```ts
 * app.put(
 * 	"/avatars/{id}",
 * 	parseBytes({ contentTypes: ["image/*"], maxSize: 256 * 1024 }),
 * 	(ctx) => json(save(ctx.params.id, ctx.body)),
 * );
 * ```
 *
 * When `parseBytes()` cannot read a body, it responds with the errors
 * `payloadTooLarge` (413) or `unsupportedMediaType` (415).
 *
 * A body that must not be read into memory can be read from
 * `request.stream`, without a parser.
 *
 * The route's type has the body that the route accepts, for the typed
 * client: bytes in a form that `fetch` sends (an `ArrayBuffer`, a view of
 * one, or a `Blob`), for each accepted content type.
 *
 * A request's body can only be read once, so only one body parser can run
 * for a request.
 */
export function parseBytes<
	const Types extends readonly string[] = readonly ["application/octet-stream"],
>(
	options: ParseBytesOptions<Types> = {},
): Chain<
	{ body: Uint8Array } & TakesBody<Record<Types[number], SentBytes>>,
	UnreadBody,
	ParseBytesError
> {
	return parser(
		"parseBytes",
		(ctx, maxSize) => ctx.request.bytes(maxSize),
		options.maxSize,
		options.contentTypes ?? DEFAULT_BYTES_TYPES,
	);
}

const DEFAULT_BYTES_TYPES: readonly string[] = ["application/octet-stream"];

function parser<Body extends string | Uint8Array>(
	name: string,
	read: (ctx: BaseContext, maxSize: number) => Awaitable<Body>,
	maxSize = DEFAULT_MAX_SIZE,
	contentTypes: readonly string[],
) {
	const accepts = contentTypeCheck(contentTypes);

	const checked = (
		ctx: BaseContext,
		body: Body,
		accepted: readonly string[],
	) => {
		const request = ctx.request;
		if (body.length === 0 && request.method !== "POST") return body;

		return accepts(request.headers.get("content-type"))
			? body
			: fail(ctx, "unsupportedMediaType", 415, { accepted });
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
	const derive = (ctx: BaseContext, accepted = contentTypes) => {
		// The body may be at hand already, and then nothing here is
		// asynchronous.
		let body;
		try {
			body = read(ctx, maxSize);
		} catch (error) {
			// What a request throws, before it reads anything, when its body
			// was read already.
			if (error instanceof TypeError) {
				throw new TypeError(
					`${name}() cannot read the body of this request, because it was read already. A body can be read once, so one body parser can run for a route.`,
					{ cause: error },
				);
			}
			return failed(ctx, error);
		}

		return typeof (body as Promise<Body>).then === "function"
			? (body as Promise<Body>).then(
					(value) => checked(ctx, value, accepted),
					(error: unknown) => failed(ctx, error),
				)
			: checked(ctx, body as Body, accepted);
	};

	return bodyParser(derive, {
		contentTypes,
		accepts,
		schema: undefined,
		wraps: false,
		failsWith: { unsupportedMediaType: 415, payloadTooLarge: 413 },
	});
}
