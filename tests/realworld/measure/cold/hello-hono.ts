/* eslint-disable no-console */
// Two routes on Hono, for cold-start.ts: what the framework itself costs a
// process that starts. On Node with @hono/node-server, on Bun and on Deno
// with their own servers.
import { Hono } from "hono";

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
const app = new Hono()
	.get("/", (c) => c.text("Hello"))
	.post("/echo", async (c) => c.json(await c.req.json<unknown>()));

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
