import { bartok } from "@bartokjs/bartok";
import { api } from "./app.ts";
import type { ConduitStore } from "./conduit.ts";

/**
 * The handler of the API, on a store and with a secret for the tokens, for
 * `serve()` or for an adapter of any platform.
 */
export function createConduitHandler(conduit: ConduitStore, jwtSecret: string) {
	return bartok()
		.decorate("conduit", conduit)
		.decorate("jwtSecret", jwtSecret)
		.use("/api", api)
		.createHandler();
}
