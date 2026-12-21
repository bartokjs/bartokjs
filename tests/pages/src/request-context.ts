import { AsyncLocalStorage } from "node:async_hooks";
import { pagePathOf } from "@bartokjs/pages";
import type { BaseContext } from "bartokjs";

/**
 * The context of the request that is being answered, for what is not
 * handed it: the store that the reference of `bartokjs` has under its
 * middleware. `shared.ts` runs every request inside it.
 */
export const store = new AsyncLocalStorage<() => BaseContext>();

export const requestContext = () => store.getStore()?.();

/** What a function far from any handler says of the request it is in. */
export function whereAmI(): string {
	const ctx = requestContext();
	return ctx
		? `${ctx.request.method} ${pagePathOf(ctx.request)}`
		: "No request";
}
