/* eslint-disable no-console */
// The RealWorld API on Hono on an empty store, for cold-start.ts: on Node
// with @hono/node-server, on Bun and on Deno with their own servers.
import { createConduitApp } from "../../hono/app.ts";
import { Conduit } from "../../src/conduit.ts";

// What is used of Bun and of Deno, which are there when this runs on them.
declare const Bun: {
	serve(options: {
		port: number;
		fetch(request: Request): Response | Promise<Response>;
	}): unknown;
};
declare const Deno: {
	serve(
		options: { port: number; onListen(): void },
		fetch: (request: Request) => Response | Promise<Response>,
	): unknown;
};

const port = Number(process.env.PORT ?? 3000);
const app = createConduitApp(new Conduit(), "a secret");

if ("deno" in process.versions) {
	Deno.serve({ port, onListen: () => console.log("ready") }, app.fetch);
} else if ("bun" in process.versions) {
	Bun.serve({ port, fetch: app.fetch });
	console.log("ready");
} else {
	const { serve } = await import("@hono/node-server");
	serve({ fetch: app.fetch, port, hostname: "::" }, () => {
		console.log("ready");
	});
}
