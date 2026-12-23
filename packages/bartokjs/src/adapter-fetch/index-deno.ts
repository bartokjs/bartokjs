// `bartokjs/fetch` on Deno, where the package's conditions give this file:
// the handler for any runtime with the Fetch API, made with what Deno has
// of its own for a response, as Deno's adapter is. Nothing asks at run
// time which runtime this is.
import { DENO_WAYS } from "../adapter-deno/ways.ts";
import {
	fetchHandler,
	type createFetchHandler as CreateFetchHandler,
} from "./fetch-handler.ts";

/** `createFetchHandler()` on Deno, as documented in `fetch-handler.ts`. */
export const createFetchHandler = ((handler, options = {}) =>
	fetchHandler(handler, options, DENO_WAYS)) as typeof CreateFetchHandler;

export { dispatch, parentOf, selfFetch } from "./dispatch.ts";

export type { FetchAdapter, FetchHandlerOptions } from "./fetch-handler.ts";
export type { SelfFetchOptions } from "./dispatch.ts";
