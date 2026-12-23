import type { Awaitable } from "./composer.ts";
import { fail } from "./errors.ts";
import { failingWith, routeErrors } from "./declared.ts";
import { chain } from "./http.ts";
import type { BaseContext } from "./request.ts";

/** Whose requests `csrf()` lets through besides the site's own. */
export interface CsrfOptions {
	/**
	 * Other origins whose requests are taken as the site's own: one origin,
	 * a list of them, or a function that says whether an origin is one. An
	 * origin is written as the browser sends it: `https://app.example.com`,
	 * without a slash at its end.
	 *
	 * Without it, a request that a page of another origin made the browser
	 * send is refused, also from a subdomain beside this one.
	 *
	 * A function is asked only for a request that would be refused, and
	 * never for the origin `null`, which is nobody's.
	 */
	origins?:
		| string
		| readonly string[]
		| ((origin: string, ctx: BaseContext) => Awaitable<boolean>);
}

/**
 * Refuses a request that a page of another site made a browser send, with
 * what the browser keeps for this one (cookies, HTTP authentication): a
 * form of another site that posts here, a script of it that fetches.
 *
 * ```ts
 * const app = bartok()
 * 	.use(csrf())
 * 	.post("/transfer", parseBody(), (ctx) => transfer(ctx.body));
 * ```
 *
 * There is no token to put into a form, and nothing is kept. It goes by
 * what the browser says of the request, which a page cannot change:
 *
 * - **A `GET`, a `HEAD` and an `OPTIONS` pass.** They are what a link, an
 *   image and a preflight send, so a route for them should change nothing.
 * - **With `Sec-Fetch-Site`**, which every current browser sends over
 *   HTTPS and to `localhost`: `same-origin` passes, and so does `none`,
 *   which is what the visitor did themselves. Everything else is refused.
 * - **Without it, with `Origin`**: the origin has to be the one that the
 *   request was made to, scheme, host and port. That is what the request
 *   says of itself (`request.toURL()`), so behind a proxy that ends TLS
 *   the server has to be told so: see the options `origin` and `proxy` of
 *   `serve()`.
 * - **With neither**, the request passes: it is not from a browser, or
 *   from one so old that it says nothing.
 *
 * What is refused is answered with the error `crossSiteRequest` (403),
 * whose details say what was looked at. An error map can say what it
 * looks like.
 *
 * It belongs before whatever reads the body, and before the routes that
 * it is for.
 */
export function csrf(options: CsrfOptions = {}) {
	const origins = options.origins;

	// Whether an origin is one of the others that are trusted.
	let trusted:
		((origin: string, ctx: BaseContext) => Awaitable<boolean>) | undefined;
	if (typeof origins === "function") {
		trusted = origins;
	} else if (origins !== undefined) {
		const listed = new Set(typeof origins === "string" ? [origins] : origins);
		for (const origin of listed) {
			let written: string | undefined;
			try {
				written = new URL(origin).origin;
			} catch {
				// Not an address at all.
			}

			// Anything else would never be equal to what a browser sends, and
			// the mistake would show as requests that are refused. A star is a
			// host to a URL, and a pattern to whoever wrote it.
			if (written !== origin || origin.includes("*")) {
				throw new TypeError(
					`csrf: "${origin}" is not a valid origin. Write an origin as browsers send it, such as "https://app.example.com". For other rules, pass a function`,
				);
			}
		}

		trusted = (origin) => listed.has(origin);
	}

	return chain<BaseContext>()
		.meta(routeErrors, failingWith({ crossSiteRequest: 403 }))
		.beforeHandler((ctx) => {
			const request = ctx.request;
			const method = request.method;
			if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

			const headers = request.headers;
			// An empty one is as good as none.
			const site = headers.get("sec-fetch-site") || null;
			if (site === "same-origin" || site === "none") return;

			const origin = headers.get("origin") || null;
			let own: string | null = null;
			if (site === null) {
				// Not a browser, or one that says nothing.
				if (origin === null) return;

				// What a browser sends is in lower case and without the port that
				// its scheme has anyway, and so is the origin of a URL.
				own = request.toURL()?.origin ?? null;
				if (origin === own) return;
			}

			const refuse = () =>
				fail(ctx, "crossSiteRequest", 403, { site, origin, own });

			if (!trusted || origin === null || origin === "null") return refuse();

			const may = trusted(origin, ctx);
			// Whatever has a `then` is waited for, as in the run.
			return typeof (may as { then?: unknown }).then === "function"
				? Promise.resolve(may).then((may) => (may ? undefined : refuse()))
				: may
					? undefined
					: refuse();
		});
}
