import { chain } from "../http.ts";
import type { BaseContext } from "../request.ts";

/** Options of `requestId()`. */
export interface RequestIdOptions {
	/**
	 * Source of an ID that the request arrived with, to be reused: the name
	 * of a header (`"cf-ray"` behind Cloudflare), a list of names, where the
	 * first header that the request has is used, or a function for an ID
	 * that is not in a header (on AWS Lambda,
	 * `ctx.request.adapter.context.awsRequestId`).
	 *
	 * A request without such an ID gets a generated one. Without this
	 * option, every request gets a generated ID.
	 *
	 * A header's value is written by the client, unless a trusted proxy sets
	 * the header. The value is cut at 128 characters, and a value with
	 * anything but visible ASCII characters is ignored. The function's
	 * return value is used as it is.
	 */
	from?:
		| string
		| readonly string[]
		| ((ctx: BaseContext) => string | null | undefined);
	/**
	 * Generates an ID. By default, `crypto.randomUUID()`.
	 */
	generate?: (ctx: BaseContext) => string;
	/**
	 * Sends the ID in a response header too: `true` for `x-request-id`, or
	 * the name of another header. Without this option, responses are not
	 * changed.
	 */
	header?: boolean | string;
}

// How long an ID from a header may be. What is longer is cut.
const LONGEST = 128;

// The visible characters of ASCII: no space, no control character, nothing
// that a log or a header would have to escape.
const VISIBLE = /^[\x21-\x7e]+$/;

/**
 * Gives every request an ID, as `ctx.requestId`: the ID that the request
 * arrived with, from a proxy or a platform, or a generated one.
 *
 * ```ts
 * const app = bartok()
 * 	.use(requestId({ from: "cf-ray" }))
 * 	.get("/", (ctx) => text(ctx.requestId));
 * ```
 *
 * Use the ID to tell the log lines of one request apart, and to pass it on
 * to the services that the request calls. The ID is not a secret and
 * proves nothing. An ID from a header is whatever the client sent, unless
 * a proxy that every request comes through sets the header.
 */
export function requestId(options: RequestIdOptions = {}) {
	const { from, generate, header } = options;

	const names =
		typeof from === "string"
			? [from.toLowerCase()]
			: typeof from === "function" || from === undefined
				? undefined
				: from.map((name) => name.toLowerCase());
	const ask = typeof from === "function" ? from : undefined;

	const built = chain<BaseContext>().derive("requestId", (ctx): string => {
		if (names !== undefined) {
			const headers = ctx.request.headers;
			for (const name of names) {
				let value = headers.get(name);
				if (!value) continue;
				if (value.length > LONGEST) value = value.slice(0, LONGEST);
				if (VISIBLE.test(value)) return value;
			}
		} else if (ask !== undefined) {
			const value = ask(ctx);
			if (value) return value;
		}

		return generate ? generate(ctx) : crypto.randomUUID();
	});

	if (!header) return built;

	const name = header === true ? "x-request-id" : header.toLowerCase();
	return built.afterSerialization((response, ctx) => {
		response.headers.set(name, ctx.requestId);
	});
}
