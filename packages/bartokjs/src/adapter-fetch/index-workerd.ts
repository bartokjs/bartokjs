// `bartokjs/fetch` in workerd, where the package's conditions give this
// file: the handler for any runtime with the Fetch API, whose requests say
// that this is workerd. Nothing asks at run time which runtime this is.
// (A worker of Cloudflare has an adapter of its own, `bartokjs/cloudflare`.)
import {
	fetchHandler,
	type createFetchHandler as CreateFetchHandler,
} from "./fetch-handler.ts";

/** `createFetchHandler()` in workerd, as documented in `fetch-handler.ts`. */
export const createFetchHandler = ((app, options = {}) =>
	fetchHandler(app, options, {
		runtime: "workerd",
		encodesBodies: true,
	})) as typeof CreateFetchHandler;

export { dispatch, parentOf, selfFetch } from "./dispatch.ts";

export type { FetchAdapter, FetchHandlerOptions } from "./fetch-handler.ts";
export type { SelfFetchOptions } from "./dispatch.ts";
