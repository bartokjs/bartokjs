import { compose } from "../http.ts";
import type { BaseContext } from "../request.ts";

/** Where `requestId()` has the ID of a request from. */
export interface RequestIdOptions {
	/**
	 * Where an ID that the request came with is found, to be used again:
	 * the name of a header (`"cf-ray"` behind Cloudflare), a list of names,
	 * of which the first that the request has counts, or a function for what
	 * is in no header (on AWS Lambda, the `awsRequestId` of the context
	 * that the request's `adapter` has).
	 *
	 * Where the request has none, one is made up. Without this option one
	 * is made up for every request.
	 *
	 * A header is the client's text, unless a proxy that is trusted writes
	 * it: it is cut at 128 characters, and one with anything in it but the
	 * visible characters of ASCII is not taken. What a function returns is
	 * taken as it is.
	 */
	from?:
		| string
		| readonly string[]
		| ((ctx: BaseContext) => string | null | undefined);
	/**
	 * Makes an ID up. Without it, `crypto.randomUUID()`.
	 */
	generate?: (ctx: BaseContext) => string;
	/**
	 * Says the ID in a header of the response too: `true` for
	 * `x-request-id`, or the name of another. Without it no response is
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
 * Gives every request an ID, as `ctx.requestId`: one that the request came
 * with, from a proxy or a platform, or one that is made up.
 *
 * ```ts
 * const app = bartok()
 * 	.use(requestId({ from: "cf-ray" }))
 * 	.get("/", (ctx) => text(ctx.requestId));
 * ```
 *
 * It is for telling the lines of one request apart in a log, and for
 * giving to what the request asks in turn. It is no secret and proves
 * nothing: an ID from a header is whatever was sent, unless the header is
 * written by a proxy that every request comes through.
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

	const chain = compose<BaseContext>().derive("requestId", (ctx): string => {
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

	if (!header) return chain;

	const name = header === true ? "x-request-id" : header.toLowerCase();
	return chain.afterSerialization((response, ctx) => {
		response.headers.set(name, ctx.requestId);
	});
}
