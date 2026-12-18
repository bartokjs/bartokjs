import { chain, rewrite, type BaseContext } from "bartokjs";

/**
 * What the app has before its pages: the server uses it, and the written
 * routes are told of it (`context` in `vite.config.ts`).
 *
 * A hook of the app's own that sends a request elsewhere before any page
 * is looked for: with a redirect, and without the reader knowing.
 */
export const shared = chain<BaseContext>().beforeHandler((ctx) => {
	if (ctx.request.path === "/before-route/redirect") {
		return new Response(null, {
			status: 302,
			headers: { location: "/before-route/redirected" },
		});
	}

	if (ctx.request.path === "/before-route/rewrite") {
		return rewrite("/before-route/rewritten");
	}
});
