import { createServer, type Server } from "node:http";
import { bartok, type BaseContext } from "@bartokjs/bartok";
import { createNodeListener } from "@bartokjs/bartok/node";
import { api } from "./app.ts";
import type { Conduit } from "./conduit.ts";

/**
 * A Node server for the API, on a store and with a secret for the tokens.
 * It is not listening yet.
 */
export function createConduitServer(
	conduit: Conduit,
	jwtSecret: string,
): Server {
	const handler = bartok<BaseContext>()
		.decorate("conduit", conduit)
		.decorate("jwtSecret", jwtSecret)
		.use(api)
		.createHandler({ baseKeys: ["request"] });

	return createServer(createNodeListener(handler));
}
