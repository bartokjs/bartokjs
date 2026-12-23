import { defineMeta, type ResolvedRoute } from "./composer.ts";
import { chain } from "./http.ts";
import type { BaseContext, BartokRequest } from "./request.ts";
import { BartokResponse } from "./response.ts";

/**
 * What `trailingSlash()` does with a request whose path ends with a slash:
 *
 * - `"redirect"` redirects it to the path without the slash.
 * - `"canonical"` handles it, and names the path without the slash in the
 *   response's `Link` header, with `rel="canonical"`.
 * - `"ignore"` handles it as any other request.
 */
export type TrailingSlashPolicy = "redirect" | "canonical" | "ignore";

/**
 * A route's own policy, in place of the one given to `trailingSlash()`:
 *
 * ```ts
 * app.get("/legacy", meta(trailingSlashPolicy, "ignore"), legacy);
 * ```
 *
 * Only takes effect with a `trailingSlash()` before the route, which reads
 * it. It also applies to a route whose pattern ends with `{+name}`, which
 * `trailingSlash()` leaves alone otherwise. The routes that `serveStatic()`
 * adds with `exact` have `"ignore"`: a directory's index file is served at
 * the path with the slash.
 */
export const trailingSlashPolicy = defineMeta<TrailingSlashPolicy>(
	undefined,
	"trailingSlashPolicy",
);

// What the last `trailingSlash()` before a route was given.
const policyOfPlugin = defineMeta<TrailingSlashPolicy>("ignore");

// A pattern whose value has the slashes at the end of the path.
const TAKES_THE_REST = /\{\+[^}]*\}$/;

// A link that the response has already, among those of its `Link` header.
const HAS_CANONICAL = /;\s*rel\s*=\s*"?[^",;]*\bcanonical\b/i;

/**
 * Makes the path without a trailing slash the only address of a page, or
 * its canonical one. `/about` and `/about/` match the same route, and
 * without this plugin they get the same response.
 *
 * ```ts
 * const app = bartok()
 * 	.use(trailingSlash("redirect"))
 * 	.get("/about", () => html(about));
 * ```
 *
 * With `"redirect"`, `/about/` is redirected to `/about` with a 308. With
 * `"canonical"`, `/about/` is handled, and a response with the status 200
 * gets the header `Link: </about>; rel="canonical"`, unless the route set
 * a canonical link in that header itself. Both keep the query string.
 *
 * Only `GET` and `HEAD` requests for the routes after it are affected.
 * Every other request is handled as without the plugin:
 *
 * - a request that no route matches
 * - a request with an `Upgrade` header, since a WebSocket client does not
 *   follow a redirect
 * - a request for a route whose pattern ends with `{+name}`, which has the
 *   slash in the parameter's value, unless the route has a policy of its own
 * - a request whose path starts with two slashes, which would be the
 *   address of another host in the response
 *
 * `trailingSlashPolicy` sets the policy of a single route.
 */
export function trailingSlash(policy: TrailingSlashPolicy) {
	// The route is not there for `onNoRoute`, whose hooks run as well.
	return chain<BaseContext & { route?: ResolvedRoute }>()
		.meta(policyOfPlugin, policy)
		.beforeHandler((ctx) => {
			const to = withoutSlash(ctx.request, ctx.route);
			if (to === undefined || policyFor(ctx.route!) !== "redirect") return;

			// Not a typed response: the typed client never asks for a path with
			// a slash at the end, so a route's types do not say this.
			return new BartokResponse(null, {
				status: 308,
				headers: { location: to },
			});
		})
		.afterSerialization((response, ctx) => {
			if (response.status !== 200) return;

			const to = withoutSlash(ctx.request, ctx.route);
			if (to === undefined || policyFor(ctx.route!) !== "canonical") return;

			const links = response.headers.get("link");
			if (links !== null && HAS_CANONICAL.test(links)) return;

			// The query string is as the client sent it, and a `>` in it would
			// end the address.
			const address = to.replaceAll(">", "%3E");
			response.headers.append("link", `<${address}>; rel="canonical"`);
		});
}

function policyFor(route: ResolvedRoute): TrailingSlashPolicy {
	return (
		trailingSlashPolicy.get(route) ??
		(TAKES_THE_REST.test(route.pattern) ? "ignore" : policyOfPlugin.get(route))
	);
}

// The address without the slashes at the end of its path, or nothing for a
// request that is left alone. Of the path that the client sent: one that the
// request was rewritten to is not the client's to know.
function withoutSlash(
	request: BartokRequest,
	route: ResolvedRoute | undefined,
): string | undefined {
	const path = request.originalPath;
	let end = path.length;
	while (end > 1 && path.charCodeAt(end - 1) === 47 /* / */) end--;
	if (end === path.length || route === undefined) return undefined;

	const { method } = request;
	if (method !== "GET" && method !== "HEAD") return undefined;

	// `//example.com/a` is a path here, and the page `/a` of another host
	// where it is an address.
	if (end > 1 && path.charCodeAt(1) === 47) return undefined;

	if (request.headers.has("upgrade")) return undefined;

	return path.slice(0, end) + request.queryString;
}
