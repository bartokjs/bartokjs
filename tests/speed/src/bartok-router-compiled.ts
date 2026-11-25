import { createServer } from "node:http";
import { compileRouteMatcher } from "@bartokjs/bartok/compiler";
import { createNodeListener } from "@bartokjs/bartok/node";
import { app } from "./bartok-router-common.ts";

createServer(
	createNodeListener(
		app.createHandler({
			baseKeys: ["request"],
			compileMatcher: compileRouteMatcher,
		}),
	),
).listen(3000);
