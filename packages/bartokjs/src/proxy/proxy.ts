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
 * Creates a reverse proxy: an app that forwards every request under the
 * path where it is used to another server, and responds with that
 * server's responses.
 *
 * ```ts
 * const app = bartok()
 * 	.get("/", () => text("Hello"))
 * 	// `/api/users?page=2` is asked of the other as `/v2/users?page=2`.
 * 	.use("/api", proxy("http://127.0.0.1:4000/v2"));
 * ```
 *
 * `proxy()` works like `mount()`: it returns an app with a single route,
 * which matches every method and every path. The hooks before the `use`
 * run for it, and a more specific route matches first. The `handler` of
 * the returned app is a handler for a route of an ordinary app.
 *
 * **The request is forwarded**: the method, the path that the request was
 * routed by (without the prefix, unless `stripPrefix` is `false`) after
 * the target's path, the query string, the body as it arrives, and the
 * headers, including the client's cookies and `authorization`. The
 * hop-by-hop headers are not forwarded (`connection` and the headers that
 * it names, `transfer-encoding`, `upgrade`, and the like), and neither is
 * `host`, which is the target's. The other server receives the client's
 * details in `x-forwarded-*`, unless `forwarded` is `false`.
 *
 * **The response** has the other server's status, its headers except the
 * hop-by-hop headers, and its body as it arrives, with every `set-cookie`
 * as a separate header. A redirect goes to the client, and is not
 * followed. Nothing in the response is rewritten. A `location` header and
 * a cookie's domain stay as the other server set them.
 *
 * **A body that the other server compressed** goes to the client as it is
 * when the runtime allows it: on Node, where the request is sent through
 * `node:http`, and on Bun. On other runtimes, `fetch` decodes the body,
 * and the proxy removes `content-encoding` and `content-length` from the
 * response, because they would be wrong for the decoded body. There, the
 * proxy removes the client's `accept-encoding`, and `fetch` requests the
 * encodings that the runtime can decode, whatever the client accepts.
 *
 * **Errors.** A server that cannot be reached, or that fails before it
 * responds, results in a 502. A server that does not start its response
 * within `timeout` results in a 504. Both responses are empty, and both
 * errors are reported, unless `onError` responds instead. A server that
 * fails in the middle of its body breaks the client's response too.
 *
 * **WebSockets are not supported.** The other server receives a WebSocket
 * request as a request without an upgrade.
 *
 * @throws {TypeError} If the target is not an `http:` or `https:` URL, or
 * has a query string, a fragment, or credentials.
 */
export function proxy<Ctx extends BaseContext = BaseContext>(
	target: string | URL,
	options: ProxyOptions<Ctx> = {},
): Mount<Ctx> {
	return makeProxy(target, options, undefined, false);
}
