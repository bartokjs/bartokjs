import type { TypedResponse } from "hono";
import type { ConduitStore } from "../src/conduit.ts";

/**
 * What every handler of the API finds in its context, as `c.var`. The app
 * that the routes are mounted in sets these: see `app.ts`.
 */
export interface Env {
	Variables: {
		/** The store. */
		conduit: ConduitStore;
		/** The secret that tokens are signed with. */
		jwtSecret: string;
	};
}

// What `c.notFound()` gives, for the types of the routes: without this a
// handler that calls it has a response that Hono's client knows nothing
// about, and then knows nothing about the handler's other answers either.
// The app's `notFound` in `app.ts` is what makes it true.
declare module "hono" {
	interface NotFoundResponse
		extends Response, TypedResponse<null, 404, "body"> {}
}
