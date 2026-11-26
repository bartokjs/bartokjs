import { createServer, type Server } from "node:http";
import { bartok } from "@bartokjs/bartok";
import { createNodeListener } from "@bartokjs/bartok/node";
import { api } from "./app.ts";
import type { ConduitStore } from "./conduit.ts";

/**
 * The handler of the API, on a store and with a secret for the tokens, for
 * an adapter of any platform.
 */
export function createConduitHandler(conduit: ConduitStore, jwtSecret: string) {
	return bartok()
		.decorate("conduit", conduit)
		.decorate("jwtSecret", jwtSecret)
		.use("/api", api)
		.createHandler();
}

/** A Node server for the API. It is not listening yet. */
export function createConduitServer(
	conduit: ConduitStore,
	jwtSecret: string,
): Server {
	return createServer(
		createNodeListener(createConduitHandler(conduit, jwtSecret)),
	);
}
