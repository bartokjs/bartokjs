/* eslint-disable no-console */
// The RealWorld API with a filled store, for the load test: see run.ts.
//   ENGINE=plain|compiled   which route engine to use
//   ADAPTER=bun             Bun's own server, when this runs on Bun
//   ADAPTER=deno            Deno's own server, when this runs on Deno
//   ADAPTER=uws             uWebSockets.js, which runs on Node alone
//   PORT                    where to listen (3000)
//   TARGETS, COUNT          write this many Vegeta targets to this file
import { bartok, text } from "@bartokjs/bartok";
import { serve as serveOnBun } from "@bartokjs/bartok/bun";
import { compileRouteMatcher } from "@bartokjs/bartok/compiler";
import { serve as serveOnDeno } from "@bartokjs/bartok/deno";
import { serve as serveOnNode } from "@bartokjs/bartok/node";
import { api } from "../src/app.ts";
import { Conduit } from "../src/conduit.ts";
import "./memory-report.ts";
import { routes } from "./routes.ts";
import { seed } from "./seed.ts";
import { writeTargets } from "./targets.ts";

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

if (process.env.ADAPTER === "uws") {
	// Imported here: the library has no binary for Bun, where this file
	// runs too.
	const { createUWebSocketsHandler } = await import("@bartokjs/uwebsockets");
	const { default: uWS } = await import("uWebSockets.js");
	await new Promise<void>((resolve, reject) => {
		uWS
			.App()
			.any("/*", createUWebSocketsHandler(handler))
			.listen(port, (socket) => {
				if (socket) resolve();
				else reject(new Error(`Could not listen on port ${port}`));
			});
	});
} else {
	// The server of `node:http` also when this runs on Bun or on Deno,
	// unless told: the two are compared there. The signal is seen to below.
	const serve =
		process.env.ADAPTER === "bun"
			? serveOnBun
			: process.env.ADAPTER === "deno"
				? serveOnDeno
				: serveOnNode;
	await serve(handler, { port, silent: true, gracefulShutdown: false }).ready;
}
console.log("ready");

// So that a profile, if one is being taken, is written when the run ends.
process.once("SIGTERM", () => process.exit(0));
