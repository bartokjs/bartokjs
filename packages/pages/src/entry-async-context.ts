// The request's context in an `AsyncLocalStorage`, for an app that wants
// one: the only module of the package that imports `node:async_hooks`, and
// an entry of its own for that reason. The server's alone.
import { AsyncLocalStorage } from "node:async_hooks";
import { chain, type BaseContext } from "bartokjs";
import { requestContextFrom } from "./request-context.ts";

const store = new AsyncLocalStorage<() => BaseContext>();

/**
 * Returns the context of the request that is being handled, or `undefined`
 * outside a request, and in a request whose route is not behind
 * `asyncContext()`.
 *
 * The context is as it is at the point that the request has reached, with
 * what later hooks added to it. The type parameter is the type of the
 * result. Nothing checks it.
 *
 * Only for code that the server alone runs: this module imports
 * `node:async_hooks`, which a browser does not have. A component reads the
 * context with the renderer's `useRequestContext()`.
 */
export function requestContext<Context extends BaseContext = BaseContext>():
	| Context
	| undefined {
	return store.getStore()?.() as Context | undefined;
}

/**
 * Creates a chain that keeps the request's context in an
 * `AsyncLocalStorage` while the routes after it handle a request:
 *
 * ```ts
 * const app = bartok().use(asyncContext()).use(pages);
 * ```
 *
 * `requestContext()` then returns the context from anywhere on the server.
 * A query that is called on the server without a context finds it too, so
 * `search({ text })` works on both sides, in a component as in a load
 * function.
 *
 * It is a middleware, which costs a request more than a hook does. It
 * requires a platform with `node:async_hooks`: Node, Bun, Deno, and
 * Cloudflare Workers with the `nodejs_compat` compatibility flag.
 */
export function asyncContext() {
	requestContextFrom(requestContext);
	return chain<BaseContext>().use((_ctx, next, current) =>
		store.run(current, next),
	);
}
