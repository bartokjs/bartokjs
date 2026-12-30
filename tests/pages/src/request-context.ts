import { pagePathOf } from "@bartokjs/pages";
import { requestContext } from "@bartokjs/pages/async-context";

/**
 * The context of the request that is being answered, for what is not
 * handed it: the store of `@bartokjs/pages/async-context`, which
 * `shared.ts` runs every request inside (`asyncContext()`). A query that
 * the server calls plainly finds its context there too.
 */
export { requestContext };

/** What a function far from any handler says of the request it is in. */
export function whereAmI(): string {
	const ctx = requestContext();
	return ctx
		? `${ctx.request.method} ${pagePathOf(ctx.request)}`
		: "No request";
}
