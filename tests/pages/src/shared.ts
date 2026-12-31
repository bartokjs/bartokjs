import { chain, rewrite, type BaseContext } from "bartokjs";
import { pagePathOf } from "@bartokjs/pages";
import { asyncContext } from "@bartokjs/pages/async-context";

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
 * of `AsyncLocalStorage` (`asyncContext()`), for `requestContext()` and for
 * a query that the server calls without a context.
 *
 * And a content security policy for the pages under `/csp`, with a nonce
 * of the request's own, which the pages find in the context as `cspNonce`.
 * It is as strict as one can be: no script and no style but those with
 * the nonce, not even one that such a script adds (no `'strict-dynamic'`)
 * or a file of the app's own (no `'self'`).
 */
export const shared = chain<BaseContext>()
	.use(asyncContext())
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
	})
	.derive("cspNonce", (ctx) =>
		pagePathOf(ctx.request).startsWith("/csp")
			? crypto.randomUUID()
			: undefined,
	)
	.afterSerialization((response, ctx) => {
		const nonce = ctx.cspNonce;
		if (nonce !== undefined) {
			response.headers.set(
				"content-security-policy",
				`script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; ` +
					`object-src 'none'; base-uri 'self'`,
			);
		}
	});
