import { fail, type BuiltinErrors } from "./errors.ts";
import { compose, type Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";

export interface ParseJsonOptions {
	/**
	 * The largest body to accept, in bytes. A larger one is answered with a
	 * 413. The default is 1 MiB.
	 */
	maxSize?: number;
	/**
	 * The content types to accept, without parameters and in lower case.
	 * Another one is answered with a 415. The default is `application/json`
	 * alone.
	 */
	contentTypes?: readonly string[];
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
 * What comes out is `unknown`. Check it before use.
 *
 * When it cannot give a body, it answers with the errors `invalidJson`
 * (400), `payloadTooLarge` (413) or `unsupportedMediaType` (415).
 */
export function parseJson(
	options: ParseJsonOptions = {},
): Chain<{ body: unknown }, BaseContext, ParseJsonError> {
	const { maxSize = DEFAULT_MAX_SIZE, contentTypes = DEFAULT_CONTENT_TYPES } =
		options;

	const parse = (ctx: BaseContext, text: string): unknown => {
		const request = ctx.request;
		if (text === "" && request.method !== "POST") return undefined;

		const essence = /^\s*([^;\s]+)/
			.exec(request.headers.get("content-type") ?? "")?.[1]
			?.toLowerCase();
		if (essence === undefined || !contentTypes.includes(essence)) {
			return fail(ctx, "unsupportedMediaType", 415, { accepted: contentTypes });
		}

		try {
			return JSON.parse(text, dropUnsafe) as unknown;
		} catch {
			return fail(ctx, "invalidJson", 400, undefined);
		}
	};

	const failed = (ctx: BaseContext, error: unknown) => {
		// What a request throws for a body over the limit.
		if (error instanceof RangeError) {
			return fail(ctx, "payloadTooLarge", 413, { maxSize });
		}
		throw error;
	};

	return compose<BaseContext>().derive("body", (ctx) => {
		// The body may be at hand already, and then nothing here is
		// asynchronous.
		let text;
		try {
			text = ctx.request.text(maxSize);
		} catch (error) {
			return failed(ctx, error);
		}

		return typeof text === "string"
			? parse(ctx, text)
			: text.then(
					(value) => parse(ctx, value),
					(error: unknown) => failed(ctx, error),
				);
		// The value is `unknown`, which swallows the responses in the type
		// that is inferred, so the type is written out.
	}) as Chain<{ body: unknown }, BaseContext, ParseJsonError>;
}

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
