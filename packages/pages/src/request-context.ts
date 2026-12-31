// Where a query that is called on the server without a request context
// finds one. Nothing here knows how: an app that keeps the context in an
// `AsyncLocalStorage` says so (`entry-async-context.ts` is one that does),
// and no other module of the package imports `node:async_hooks`.
import type { BaseContext } from "bartokjs";

type Find = () => BaseContext | undefined;

// Kept under a symbol of the registry and not in a variable of this
// module: in development the module of a page can have another copy of
// this package than the app's entry has, and the function that one was
// told is the one that the other asks.
const SOURCE = Symbol.for("@bartokjs/pages:request-context");
const kept = globalThis as { [SOURCE]?: Find | undefined };

/**
 * Sets the function that finds the context of the request that is being
 * handled. A query that is called on the server without a context
 * (`search({ text })`, and not `search.run(ctx, { text })`) calls it, and
 * sends its request from the context that it returns.
 *
 * `asyncContext()` of `@bartokjs/pages/async-context` sets one. Use this
 * function for an app that already keeps its context in an
 * `AsyncLocalStorage` of its own:
 *
 * ```ts
 * const store = new AsyncLocalStorage<() => BaseContext>();
 * requestContextFrom(() => store.getStore()?.());
 *
 * const app = bartok()
 * 	.use((ctx, next, current) => store.run(current, next))
 * 	.use(pages);
 * ```
 *
 * @param find Returns the context, or `undefined` outside a request.
 * `undefined` in its place removes the function.
 */
export function requestContextFrom(find: Find | undefined): void {
	kept[SOURCE] = find;
}

/**
 * Returns the context that the function of `requestContextFrom()` finds, or
 * `undefined` without one.
 */
export function foundRequestContext(): BaseContext | undefined {
	return kept[SOURCE]?.();
}
