// `bartokjs/fetch` in workerd, where the package's conditions give this
// file: the handler for any runtime with the Fetch API, whose requests say
// that this is workerd. Nothing asks at run time which runtime this is.
// (A worker of Cloudflare has an adapter of its own, `bartokjs/cloudflare`.)
import {
	fetchHandler,
	type createFetchHandler as CreateFetchHandler,
} from "./fetch-handler.ts";

/** `createFetchHandler()`, as `fetch-handler.ts` says it, in workerd. */
export const createFetchHandler = ((handler, options = {}) =>
	fetchHandler(handler, options, {
		runtime: "workerd",
	})) as typeof CreateFetchHandler;

export { dispatch, parentOf, selfFetch } from "./dispatch.ts";

export type { FetchAdapter, FetchHandlerOptions } from "./fetch-handler.ts";
export type { SelfFetchOptions } from "./dispatch.ts";
