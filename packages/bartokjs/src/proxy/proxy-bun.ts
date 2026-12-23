// `proxy()` on Bun: the other server is asked with `fetch`, which is told
// to give a body as it was sent (`decompress: false`, Bun's own). The
// package's conditions give this file to Bun (`bartokjs/proxy`).
import type { Mount } from "../mount.ts";
import type { BaseContext } from "../request.ts";
import { makeProxy, type ProxyOptions } from "./base.ts";

export type { ProxyHeaders, ProxyOptions } from "./base.ts";

/**
 * `proxy()` as `proxy.ts` documents it, which forwards a response body as
 * the other server sent it.
 */
export function proxy<Ctx extends BaseContext = BaseContext>(
	target: string | URL,
	options: ProxyOptions<Ctx> = {},
): Mount<Ctx> {
	return makeProxy(target, options, undefined, true);
}
