/* eslint-disable no-console */
// The RealWorld API with a filled store, for the load test: see run.ts.
//   ENGINE=plain|compiled   which route engine to use
//   PORT                    where to listen (3000)
//   TARGETS, COUNT          write this many Vegeta targets to this file
import { createServer } from "node:http";
import { bartok, text, type BaseContext } from "@bartokjs/bartok";
import { compileRouteMatcher } from "@bartokjs/bartok/compiler";
import { createNodeListener } from "@bartokjs/bartok/node";
import { api } from "../src/app.ts";
import { Conduit } from "../src/conduit.ts";
import { routes } from "./routes.ts";
import { seed } from "./seed.ts";
import { writeTargets } from "./targets.ts";

const SECRET = "a secret for the load test";
const port = Number(process.env.PORT ?? 3000);

const conduit = new Conduit();
const seeded = seed(conduit);

// The pages of the app are not part of the API. Stand-ins for them make
// the router tell them apart from the rest, as a real server has to.
const pages = bartok<BaseContext>();
for (const route of routes) {
	if (route.path.startsWith("/api/")) continue;
	pages.get(route.path.replace(/:(\w+)/g, "{$1}"), () => text(route.desc));
}

const handler = bartok<BaseContext>()
	.decorate("conduit", conduit)
	.decorate("jwtSecret", SECRET)
	.use(api)
	.use(pages)
	.createHandler({
		baseKeys: ["request"],
		compileMatcher:
			process.env.ENGINE === "compiled" ? compileRouteMatcher : undefined,
		// The junk in the load is not worth a line each.
		onUnhandledError: () => {},
	});

if (process.env.TARGETS) {
	await writeTargets(
		process.env.TARGETS,
		`http://127.0.0.1:${port}`,
		SECRET,
		seeded,
		Number(process.env.COUNT ?? 20_000),
	);
}

createServer(createNodeListener(handler)).listen(port, () => {
	console.log("ready");
});

// So that a profile, if one is being taken, is written when the run ends.
process.once("SIGTERM", () => process.exit(0));
