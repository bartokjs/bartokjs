import { chain, rewrite, type BaseContext } from "bartokjs";
import { pagePathOf } from "@bartokjs/pages";
import { store } from "./request-context.ts";

/**
 * What the app has before its pages: the server uses it, and the written
 * routes are told of it (`context` in `vite.config.ts`).
 *
 * A hook of the app's own that sends a request elsewhere before any page
 * is looked for: with a redirect, and without the reader knowing. It goes
 * by the path, so it asks which page a request is for: the browser asks
 * for a page's data at another path.
 *
 * And, around all of it, a middleware that runs the request inside a store
 * of `AsyncLocalStorage`, for `requestContext()`.
 */
export const shared = chain<BaseContext>()
	.use((_ctx, next, current) => store.run(current, next))
	.beforeHandler((ctx) => {
		const path = pagePathOf(ctx.request);
		if (path === "/before-route/redirect") {
			return new Response(null, {
				status: 302,
				headers: { location: "/before-route/redirected" },
			});
		}

		if (path === "/before-route/rewrite") {
			return rewrite("/before-route/rewritten");
		}
	});
