import { createServer } from "node:http";
import { compileRouteMatcher } from "@bartokjs/bartok/compiler";
import { createNodeListener } from "@bartokjs/bartok/node";
import { app } from "./app.ts";

const handler = app.createHandler({
	baseKeys: ["request"],
	compileMatcher: compileRouteMatcher,
});

const port = Number(process.env.PORT ?? 3000);
createServer(createNodeListener(handler)).listen(port, () => {
	console.log(`Listening on http://localhost:${port}`);
});
