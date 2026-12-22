import type { ResponseHeaders } from "./headers.ts";
import { responseProtocol, type SerializedResponse } from "./response.ts";

/**
 * Says that a response depends on headers of the request, by adding their
 * names to its `Vary` header. A cache then keeps the response for requests
 * that have the same values in those headers, and for no others.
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
 * A name that the header has already is not added again, in either case of
 * its letters, and nothing is added to a `Vary: *`, which says everything.
 *
 * The response is given back. It is the same object, but for a response of
 * the Fetch API whose headers cannot be changed (a redirect, what `fetch()`
 * gave): that one is made again, with the same body.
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
