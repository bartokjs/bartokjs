/* eslint-disable no-console */
// The RealWorld API on Elysia with a filled store, for the load test: the
// same store, the same load and the same stand-ins as server.ts. On Bun it
// is served by Bun's own server, as Elysia is made for; on Node by Elysia's
// adapter for it, `@elysia/node`.
//   TOKENS=fast-jwt make and check tokens with the library that the apps on
//                   Bartok and on Fastify use, in place of `@elysia/jwt`:
//                   see variants.ts
//   PORT            where to listen (3000)
//   TARGETS, COUNT  write this many Vegeta targets to this file
import { createConduitApp } from "../elysia/app.ts";
import { Conduit } from "../src/conduit.ts";
import "./memory-report.ts";
import { routes } from "./routes.ts";
import { seed } from "./seed.ts";
import { writeTargets } from "./targets.ts";
import { useFastJwtOnElysia } from "./variants.ts";

const SECRET = "a secret for the load test";
const port = Number(process.env.PORT ?? 3000);

const conduit = new Conduit();
const seeded = await seed(conduit);

if (process.env.TOKENS === "fast-jwt") useFastJwtOnElysia(SECRET);

const app = createConduitApp(conduit, SECRET);

// The pages of the app are not part of the API. Stand-ins for them make
// the router tell them apart from the rest, as a real server has to. Each
// is a function, as a page would be: given the text itself, Elysia would
// make a response of it once, which Bun then sends without running
// anything.
for (const route of routes) {
	if (route.path.startsWith("/api/")) continue;
	app.get(route.path, () => route.desc);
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

app.listen(port);
// On Node the server is one of srvx, which Elysia's adapter keeps as `raw`,
// and it is not listening yet.
await (
	app.server as unknown as { raw?: { ready(): Promise<unknown> } }
).raw?.ready();
console.log("ready");

// So that a profile, if one is being taken, is written when the run ends.
process.once("SIGTERM", () => process.exit(0));
