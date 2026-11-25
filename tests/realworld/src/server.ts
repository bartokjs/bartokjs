import { createServer, type Server } from "node:http";
import { bartok, type BaseContext } from "@bartokjs/bartok";
import { createNodeListener } from "@bartokjs/bartok/node";
import { api } from "./app.ts";
import type { Conduit } from "./conduit.ts";

/** A Node server for the API, on a store. It is not listening yet. */
export function createConduitServer(conduit: Conduit): Server {
	const handler = bartok<BaseContext>()
		.decorate("conduit", conduit)
		.use(api)
		.createHandler({ baseKeys: ["request"] });

	return createServer(createNodeListener(handler));
}
