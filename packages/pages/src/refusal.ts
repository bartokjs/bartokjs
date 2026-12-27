// A refusal that is a response, for a hook: a hook cannot return an outcome.
// Not in `outcome.ts`, which the browser has too.
import { EmptyResponse, type OtherHeadersInit } from "bartokjs";

/**
 * A refusal as a response: an empty response with a status code, which also
 * has the data that the level's `Boundary` receives. `refusal()` creates
 * one.
 */
export class RefusalResponse<
	const Status extends number,
	Data,
> extends EmptyResponse<Status> {
	/** Data that the level's `Boundary` receives. */
	readonly data: Data;

	constructor(status: Status, data: Data, headers?: OtherHeadersInit) {
		super({ status, headers });
		this.data = data;
	}
}

/**
 * Refuses the request at a level, with a status code, as `refused()` does,
 * and returns a response. A hook in a level's `serverHooks` can return it,
 * which it cannot do with `refused()`. A `Boundary` is shown in place of
 * the level, and receives the status code and the data. The client
 * receives the data as it is. The page's response has the given headers.
 *
 * A load function, a before-load function, and a server function can
 * return it too. On a route that is not a page's, it is an empty response
 * with the status code and the headers.
 *
 * @example
 * export const members = chain().derive("user", async (ctx) => {
 * 	const user = await userOf(ctx.request);
 * 	return user ?? refusal(401, { reason: "signedOut" });
 * });
 */
export function refusal<const Status extends number, const Data = undefined>(
	status: Status,
	data?: Data,
	headers?: OtherHeadersInit,
): RefusalResponse<Status, Data> {
	return new RefusalResponse(status, data as Data, headers);
}
