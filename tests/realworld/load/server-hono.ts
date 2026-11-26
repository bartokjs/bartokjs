/* eslint-disable no-console */
// The RealWorld API on Hono with a filled store, for the load test: the
// same store, the same load and the same stand-ins as server.ts. On Node
// it is served by @hono/node-server; on Bun by Bun's own server.
//   TOKENS=fast-jwt make and check tokens with the library that the other
//                   two apps use, in place of Hono's helpers
//   PORT            where to listen (3000)
//   TARGETS, COUNT  write this many Vegeta targets to this file
import { serve } from "@hono/node-server";
import { createVerifier } from "fast-jwt";
import { createConduitApp } from "../hono/app.ts";
import { tokens } from "../hono/auth.ts";
import { signToken } from "../src/auth.ts";
import { Conduit } from "../src/conduit.ts";
import "./memory-report.ts";
import { routes } from "./routes.ts";
import { seed } from "./seed.ts";
import { writeTargets } from "./targets.ts";

// What is used of Bun, which is there when this runs on it.
declare const Bun: {
	serve(options: {
		port: number;
		fetch(request: Request): Response | Promise<Response>;
	}): unknown;
};

const SECRET = "a secret for the load test";
const port = Number(process.env.PORT ?? 3000);

const conduit = new Conduit();
const seeded = await seed(conduit);

// Hono's helpers check a token with Web Crypto, which is asynchronous and
// costs several times what fast-jwt does. This takes them out of the
// picture, to see what is left.
if (process.env.TOKENS === "fast-jwt") {
	const check = createVerifier({ key: SECRET }) as (token: string) => {
		sub?: unknown;
	};
	tokens.sign = signToken;
	tokens.verify = (token) => check(token);
}

const app = createConduitApp(conduit, SECRET);

// The pages of the app are not part of the API. Stand-ins for them make
// the router tell them apart from the rest, as a real server has to.
for (const route of routes) {
	if (route.path.startsWith("/api/")) continue;
	app.get(route.path, (c) => c.text(route.desc));
}

if (process.env.TARGETS) {
	await writeTargets(
		process.env.TARGETS,
		`http://127.0.0.1:${port}`,
		SECRET,
		seeded,
		Number(process.env.COUNT ?? 20_000),
	);
}

if ("bun" in process.versions) {
	Bun.serve({ port, fetch: app.fetch });
	console.log("ready");
} else {
	serve({ fetch: app.fetch, port, hostname: "::" }, () => {
		console.log("ready");
	});
}

// So that a profile, if one is being taken, is written when the run ends.
process.once("SIGTERM", () => process.exit(0));
