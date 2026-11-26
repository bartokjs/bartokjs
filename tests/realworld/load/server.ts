/* eslint-disable no-console */
// The RealWorld API with a filled store, for the load test: see run.ts.
//   ENGINE=plain|compiled   which route engine to use
//   ADAPTER=bun             Bun's own server, when this runs on Bun
//   PORT                    where to listen (3000)
//   TARGETS, COUNT          write this many Vegeta targets to this file
import { createServer } from "node:http";
import { bartok, text } from "@bartokjs/bartok";
import { createBunHandler, type BunServer } from "@bartokjs/bartok/bun";
import { compileRouteMatcher } from "@bartokjs/bartok/compiler";
import { createNodeListener } from "@bartokjs/bartok/node";
import { api } from "../src/app.ts";
import { Conduit } from "../src/conduit.ts";
import "./memory-report.ts";
import { routes } from "./routes.ts";
import { seed } from "./seed.ts";
import { writeTargets } from "./targets.ts";

// What is used of Bun, which is there when this runs on it.
declare const Bun: {
	serve(options: {
		port: number;
		fetch(request: Request, server: BunServer): Response | Promise<Response>;
	}): unknown;
};

const SECRET = "a secret for the load test";
const port = Number(process.env.PORT ?? 3000);

const conduit = new Conduit();
const seeded = await seed(conduit);

// The pages of the app are not part of the API. Stand-ins for them make
// the router tell them apart from the rest, as a real server has to.
const pages = bartok();
for (const route of routes) {
	if (route.path.startsWith("/api/")) continue;
	pages.get(route.path.replace(/:(\w+)/g, "{$1}"), () => text(route.desc));
}

const handler = bartok()
	.decorate("conduit", conduit)
	.decorate("jwtSecret", SECRET)
	.use("/api", api)
	.use(pages)
	.createHandler({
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

if (process.env.ADAPTER === "bun") {
	Bun.serve({ port, fetch: createBunHandler(handler) });
	console.log("ready");
} else {
	createServer(createNodeListener(handler)).listen(port, () => {
		console.log("ready");
	});
}

// So that a profile, if one is being taken, is written when the run ends.
process.once("SIGTERM", () => process.exit(0));
