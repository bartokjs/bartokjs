// `proxy()` where the other server is asked with `fetch`, which decodes a
// body: Deno, a worker, Fastly Compute, and whatever else there is. Node's
// is in `proxy-node.ts` and Bun's in `proxy-bun.ts`, and the package's
// conditions choose (`bartokjs/proxy`): nothing asks at run time which
// runtime this is, and what is bundled for a platform without Node's
// modules has nothing that names them.
import type { Mount } from "../mount.ts";
import type { BaseContext } from "../request.ts";
import { makeProxy, type ProxyOptions } from "./base.ts";

export type { ProxyHeaders, ProxyOptions } from "./base.ts";

/**
 * A reverse proxy: gives an app that hands every request under the place
 * where it is used to another server, and answers with what that server
 * answers.
 *
 * ```ts
 * const app = bartok()
 * 	.get("/", () => text("Hello"))
 * 	// `/api/users?page=2` is asked of the other as `/v2/users?page=2`.
 * 	.use("/api", proxy("http://127.0.0.1:4000/v2"));
 * ```
 *
 * It is shaped as `mount()` is: an app with one route, for every method
 * and every path, so the hooks before the `use` apply to it and a more
 * exact route is asked first. `handler` of what it returns is the handler
 * for a route of an ordinary app.
 *
 * **What is passed on.** The method, the path that the request was routed
 * by (without the prefix, unless told) after the path of the target, the
 * query string, the body as it comes, and the headers, the cookies and
 * the `authorization` of the client among them. Not passed: what is said
 * to the next server alone (`connection` and what it names,
 * `transfer-encoding`, `upgrade` and the like) and `host`, which is the
 * target's. The other server is told of the client in `x-forwarded-*`,
 * unless `forwarded` is `false`.
 *
 * **What comes back** is the status, the headers but for those of the
 * same kind, and the body as it comes, every `set-cookie` by itself. A
 * redirect is passed to the client and not followed. Nothing in the
 * answer is rewritten: a `location` and the domain of a cookie are the
 * other server's.
 *
 * **A body that the other server compressed** goes to the client as it
 * is where the runtime allows: on Node, which is asked through
 * `node:http`, and on Bun. Elsewhere `fetch` decodes it, and the proxy
 * takes `content-encoding` and `content-length` from the answer, which
 * would be wrong for what is sent; there the other server is asked for
 * what the runtime can decode, whatever the client takes.
 *
 * **What goes wrong.** A server that cannot be reached or breaks before
 * it answers is a 502, one that does not begin in `timeout` a 504: both
 * empty and reported, unless `onError` answers. One that breaks in the
 * middle of its body breaks the client's.
 *
 * **Not done**: WebSockets, which are answered by the other server as
 * requests without an upgrade.
 *
 * @throws {TypeError} If the target is no URL of `http:` or `https:`, or
 * has a query, a fragment or a user.
 */
export function proxy<Ctx extends BaseContext = BaseContext>(
	target: string | URL,
	options: ProxyOptions<Ctx> = {},
): Mount<Ctx> {
	return makeProxy(target, options, undefined, false);
}
