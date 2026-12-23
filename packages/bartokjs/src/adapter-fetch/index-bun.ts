// `bartokjs/fetch` on Bun, where the package's conditions give this file:
// the handler for any runtime with the Fetch API, made with what Bun has
// of its own for a response, as Bun's adapter is. Nothing asks at run
// time which runtime this is.
import { BUN_WAYS } from "../adapter-bun/ways.ts";
import {
	fetchHandler,
	type createFetchHandler as CreateFetchHandler,
} from "./fetch-handler.ts";

/** `createFetchHandler()` on Bun, as documented in `fetch-handler.ts`. */
export const createFetchHandler = ((handler, options = {}) =>
	fetchHandler(handler, options, BUN_WAYS)) as typeof CreateFetchHandler;

export { dispatch, parentOf, selfFetch } from "./dispatch.ts";

export type { FetchAdapter, FetchHandlerOptions } from "./fetch-handler.ts";
export type { SelfFetchOptions } from "./dispatch.ts";
