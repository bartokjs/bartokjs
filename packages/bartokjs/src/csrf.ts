import type { Awaitable } from "./composer.ts";
import { fail } from "./errors.ts";
import { failingWith, routeErrors } from "./declared.ts";
import { chain } from "./http.ts";
import type { BaseContext } from "./request.ts";

/** Options of `csrf()`. */
export interface CsrfOptions {
	/**
	 * Other origins whose requests are treated as the site's own: a single
	 * origin, a list of origins, or a function that returns whether an
	 * origin is one of them. Write an origin as browsers send it, such as
	 * `https://app.example.com`, without a trailing slash.
	 *
	 * By default, `csrf()` rejects a request that a page of another origin
	 * made the browser send, even from a sibling subdomain.
	 *
	 * The function is only called for a request that would be rejected, and
	 * never for the origin `null`, which is an opaque origin.
	 */
	origins?:
		| string
		| readonly string[]
		| ((origin: string, ctx: BaseContext) => Awaitable<boolean>);
}

/**
 * Rejects a request that a page on another site made a browser send with
 * its credentials for this site (cookies, HTTP authentication), such as a
 * form on another site that posts here, or a script there that calls
 * `fetch`.
 *
 * ```ts
 * const app = bartok()
 * 	.use(csrf())
 * 	.post("/transfer", parseBody(), (ctx) => transfer(ctx.body));
 * ```
 *
 * There is no token to put into a form, and nothing is stored. `csrf()`
 * relies on the headers that the browser sets on the request, which a page
 * cannot change:
 *
 * - **`GET`, `HEAD`, and `OPTIONS` requests pass.** They are what a link,
 *   an image, and a preflight send, so a route for them should not change
 *   anything.
 * - **With `Sec-Fetch-Site`**, which every current browser sends over
 *   HTTPS and to `localhost`, `same-origin` passes. `none` passes too,
 *   which means that the visitor started the request. Every other value is
 *   rejected.
 * - **Without `Sec-Fetch-Site`**, the `Origin` header must be the origin
 *   that the request was sent to: scheme, host, and port, as
 *   `request.toURL()` returns them. So a server behind a proxy that
 *   terminates TLS must be configured with its origin. See the options
 *   `origin` and `proxy` of `serve()`.
 * - **With neither header**, the request passes. It does not come from a
 *   browser, or it comes from a browser that is too old to send either
 *   header.
 *
 * A rejected request gets the error `crossSiteRequest` (403), whose
 * details say what was checked. An error map can define its response.
 *
 * Use it before anything that reads the body, and before the routes that
 * it protects.
 */
export function csrf(options: CsrfOptions = {}) {
	const origins = options.origins;

	// Whether an origin is one of the others that are trusted.
	let trusted:
		| ((origin: string, ctx: BaseContext) => Awaitable<boolean>)
		| undefined;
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
