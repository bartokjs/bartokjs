import { contentTypeCheck } from "./content-type.ts";
import { fail, type BuiltinErrors } from "./errors.ts";
import { compose, type Chain } from "./http.ts";
import type { UnreadBody } from "./parse-json.ts";
import type { Awaitable } from "./composer.ts";
import type { BaseContext } from "./request.ts";

export interface ParseTextOptions {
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
	 * Another one is answered with a 415. The default is `text/plain` alone.
	 *
	 * `text/*` is every subtype of `text`, and `*` is anything, also a
	 * request that does not say what it sends.
	 */
	contentTypes?: readonly string[];
}

export interface ParseBytesOptions {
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
	 * Another one is answered with a 415. The default is
	 * `application/octet-stream` alone.
	 *
	 * `image/*` is every subtype of `image`, and `*` is anything, also a
	 * request that does not say what it sends.
	 */
	contentTypes?: readonly string[];
}

/**
 * What {@link parseText} answers with when it cannot give a body: the body
 * is over the limit (413), or its content type is not one that is accepted
 * (415). An error map can say what these look like.
 */
export type ParseTextError = BuiltinErrors[
	"payloadTooLarge" | "unsupportedMediaType"];

/**
 * What {@link parseBytes} answers with when it cannot give a body: the body
 * is over the limit (413), or its content type is not one that is accepted
 * (415). An error map can say what these look like.
 */
export type ParseBytesError = BuiltinErrors[
	"payloadTooLarge" | "unsupportedMediaType"];

const DEFAULT_MAX_SIZE = 1024 * 1024;

/**
 * Reads the request body as text and puts it in the context as `body`, a
 * string.
 *
 * - The body is read with a size limit, and its content type is checked.
 * - It is decoded as UTF-8, whatever `charset` its content type has. Bytes
 *   that are not UTF-8 become U+FFFD, and a byte order mark is left out.
 * - A request without a body gives `""`, whatever its content type, unless
 *   its method is `POST`: a `POST` always has to say what it sends.
 *
 * ```ts
 * app.post("/notes", parseText(), (ctx) => json(save(ctx.body)));
 * ```
 *
 * It is also the way to a body as it was sent, for what has to be checked
 * before it is parsed, such as the signature of a webhook:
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
 * When it cannot give a body, it answers with the errors `payloadTooLarge`
 * (413) or `unsupportedMediaType` (415).
 *
 * Checking the type does not keep a form on another site from posting here,
 * as it does for JSON: a form can send `text/plain`.
 *
 * A request's body can be read once, so one parser can run for a request.
 */
export function parseText(
	options: ParseTextOptions = {},
): Chain<{ body: string }, UnreadBody, ParseTextError> {
	return parser(
		"parseText",
		(ctx, maxSize) => ctx.request.text(maxSize),
		options.maxSize,
		options.contentTypes ?? DEFAULT_TEXT_TYPES,
	) as Chain<{ body: string }, UnreadBody, ParseTextError>;
}

const DEFAULT_TEXT_TYPES: readonly string[] = ["text/plain"];

/**
 * Reads the request body into memory and puts it in the context as `body`,
 * a `Uint8Array`.
 *
 * - The body is read with a size limit, and its content type is checked.
 * - A request without a body gives an empty array, whatever its content
 *   type, unless its method is `POST`: a `POST` always has to say what it
 *   sends.
 *
 * ```ts
 * app.put(
 * 	"/avatars/{id}",
 * 	parseBytes({ contentTypes: ["image/*"], maxSize: 256 * 1024 }),
 * 	(ctx) => json(save(ctx.params.id, ctx.body)),
 * );
 * ```
 *
 * When it cannot give a body, it answers with the errors `payloadTooLarge`
 * (413) or `unsupportedMediaType` (415).
 *
 * A body that should not be in memory is read from `request.stream`, with
 * no parser.
 *
 * A request's body can be read once, so one parser can run for a request.
 */
export function parseBytes(
	options: ParseBytesOptions = {},
): Chain<{ body: Uint8Array }, UnreadBody, ParseBytesError> {
	return parser(
		"parseBytes",
		(ctx, maxSize) => ctx.request.bytes(maxSize),
		options.maxSize,
		options.contentTypes ?? DEFAULT_BYTES_TYPES,
	) as Chain<{ body: Uint8Array }, UnreadBody, ParseBytesError>;
}

const DEFAULT_BYTES_TYPES: readonly string[] = ["application/octet-stream"];

function parser<Body extends string | Uint8Array>(
	name: string,
	read: (ctx: BaseContext, maxSize: number) => Awaitable<Body>,
	maxSize = DEFAULT_MAX_SIZE,
	contentTypes: readonly string[],
) {
	const accepts = contentTypeCheck(contentTypes);

	const checked = (ctx: BaseContext, body: Body) => {
		const request = ctx.request;
		if (body.length === 0 && request.method !== "POST") return body;

		return accepts(request.headers.get("content-type"))
			? body
			: fail(ctx, "unsupportedMediaType", 415, { accepted: contentTypes });
	};

	const failed = (ctx: BaseContext, error: unknown) => {
		// What a request throws for a body over the limit.
		if (error instanceof RangeError) {
			return fail(ctx, "payloadTooLarge", 413, { maxSize });
		}
		throw error;
	};

	return compose().derive("body", (ctx) => {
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
					(value) => checked(ctx, value),
					(error: unknown) => failed(ctx, error),
				)
			: checked(ctx, body as Body);
	});
}
