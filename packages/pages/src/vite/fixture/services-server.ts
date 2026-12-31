// The app's own services for a request: the generator is given this module
// as the routes plugin's `serverServices` names it.
import type { CtxOf } from "../../index.ts";
import type { shared } from "./shared.ts";

export default function services(ctx: CtxOf<typeof shared>) {
	return { tenant: { name: ctx.tenant }, onServer: true as const };
}
