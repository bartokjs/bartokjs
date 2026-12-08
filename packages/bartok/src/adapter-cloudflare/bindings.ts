import { compose, type Chain } from "../http.ts";
import type { BaseContext } from "../request.ts";
// For the adapter's entry among the adapters.
import type {} from "./cloudflare-handler.ts";

/**
 * Puts the bindings of the worker into the context as `env`, with the type
 * that the program says they have:
 *
 * ```ts
 * const app = bartok()
 * 	.use(bindings<Env>())
 * 	.get("/greeting", (ctx) => text(ctx.env.GREETING));
 * ```
 *
 * `Env` is the program's to say, as the interface that `wrangler types`
 * writes. Nothing checks it: it is what the worker was given as its
 * second argument.
 *
 * @throws For a request that did not come through
 * `createCloudflareHandler()`, which has no bindings.
 */
export function bindings<Env>(): Chain<{ env: Env }, BaseContext> {
	return compose<BaseContext>().derive("env", (ctx) => {
		const adapter = ctx.request.adapter;
		if (adapter.name !== "cloudflare") {
			throw new Error(
				"bindings() found no bindings: the request did not come through createCloudflareHandler()",
			);
		}

		return adapter.env as Env;
	});
}
