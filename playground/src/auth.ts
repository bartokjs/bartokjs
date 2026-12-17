import { chain, fail } from "@bartokjs/bartok";

/**
 * Who is asking, for the routes that need to know. It knows nothing of
 * pages: a request that nobody can be named for is answered with an error
 * by name, which is a 401 unless an error map says otherwise.
 *
 * There is no login here: a name in the query string is the member.
 */
export const members = chain().derive("user", (ctx) => {
	const name = new URLSearchParams(ctx.request.queryString).get("as");
	return name ? { name } : fail(ctx, "unauthenticated", 401);
});
