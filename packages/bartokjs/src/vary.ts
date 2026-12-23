import type { ResponseHeaders } from "./headers.ts";
import { responseProtocol, type SerializedResponse } from "./response.ts";

/**
 * Declares that a response depends on request headers, by adding their
 * names to the response's `Vary` header. A cache then serves the cached
 * response only to requests with the same values in those headers.
 *
 * ```ts
 * const greeting = acceptLanguage(ctx.request.headers.get("accept-language"), {
 * 	en: "Hello!",
 * 	fr: "Bonjour !",
 * 	"*": "Hello!",
 * });
 * return vary(text(greeting), "Accept-Language");
 * ```
 *
 * A name that the `Vary` header already has, in any letter case, is not
 * added again. Nothing is added to `Vary: *`, which already covers every
 * header.
 *
 * Returns the same response object, except for a Fetch API response whose
 * headers cannot be changed (a redirect, or a response that `fetch()`
 * returned). Such a response is created again, with the same body.
 */
export function vary<R extends { readonly headers: ResponseHeaders }>(
	response: R,
	...names: string[]
): R {
	const changeable = responseProtocol.changeable!(
		response as unknown as SerializedResponse,
	) as unknown as R;

	const headers = changeable.headers;
	const present = headers.get("vary");
	const said =
		present === null
			? []
			: present.split(",").map((name) => name.trim().toLowerCase());
	if (said.includes("*")) return changeable;

	for (const name of names) {
		const lower = name.toLowerCase();
		if (said.includes(lower)) continue;
		said.push(lower);
		headers.append("vary", name);
	}

	return changeable;
}
