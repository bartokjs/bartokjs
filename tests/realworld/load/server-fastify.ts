/* eslint-disable no-console */
// The RealWorld API on Fastify with a filled store, for the load test: the
// same store, the same load and the same stand-ins as server.ts.
//   PORT            where to listen (3000)
//   TARGETS, COUNT  write this many Vegeta targets to this file
import { createConduitApp } from "../fastify/app.ts";
import { Conduit } from "../src/conduit.ts";
import "./memory-report.ts";
import { routes } from "./routes.ts";
import { seed } from "./seed.ts";
import { writeTargets } from "./targets.ts";

const SECRET = "a secret for the load test";
const port = Number(process.env.PORT ?? 3000);

const conduit = new Conduit();
const seeded = await seed(conduit);

const app = createConduitApp(conduit, SECRET);

// Fastify writes a response from its schema, with fast-json-stringify. This
// takes the schemas of the responses away, so that it uses JSON.stringify
// like the app on Bartok does, to see what the schemas cost or save.
if (process.env.RESPONSE_SCHEMAS === "off") {
	app.addHook("onRoute", (route) => {
		if (route.schema) route.schema = { ...route.schema, response: undefined };
	});
}

// The pages of the app are not part of the API. Stand-ins for them make
// the router tell them apart from the rest, as a real server has to.
for (const route of routes) {
	if (route.path.startsWith("/api/")) continue;
	app.get(route.path, (_request, reply) => reply.send(route.desc));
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

await app.listen({ port, host: "::" });
console.log("ready");

// So that a profile, if one is being taken, is written when the run ends.
process.once("SIGTERM", () => process.exit(0));
