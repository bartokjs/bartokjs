import { chain, type Chain } from "../http.ts";
import type { BaseContext } from "../request.ts";
// For the adapter's entry among the adapters.
import type {} from "./cloudflare-handler.ts";

/**
 * Makes the worker's bindings available on `ctx.env`, with the type that
 * the program declares:
 *
 * ```ts
 * const app = bartok()
 * 	.use(bindings<Env>())
 * 	.get("/greeting", (ctx) => text(ctx.env.GREETING));
 * ```
 *
 * The program provides `Env`, such as the interface that
 * `cf workers types` generates. Nothing checks it. The value is the worker's
 * second argument.
 *
 * @throws For a request that did not come through
 * `createCloudflareHandler()`, which has no bindings.
 */
export function bindings<Env>(): Chain<{ env: Env }, BaseContext> {
	return chain<BaseContext>().derive("env", (ctx) => {
		const adapter = ctx.request.adapter;
		if (adapter.name !== "cloudflare") {
			throw new Error(
				"bindings() found no bindings: the request did not come through createCloudflareHandler()",
			);
		}

		return adapter.env as Env;
	});
}
