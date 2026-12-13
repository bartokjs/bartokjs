/* eslint-disable no-console */
// Two routes on Elysia, for cold-start.ts: what the framework itself costs
// a process that starts. On Bun with Bun's own server, on Node with Elysia's
// adapter for it.
import { node } from "@elysia/node";
import { Elysia } from "elysia";

const port = Number(process.env.PORT ?? 3000);
const app = new Elysia({
	adapter: "bun" in process.versions ? undefined : node(),
})
	.get("/", () => "Hello")
	.post("/echo", ({ body }) => body)
	.listen(port);

// On Node the server is one of srvx, which Elysia's adapter keeps as `raw`,
// and it is not listening yet.
await (
	app.server as unknown as { raw?: { ready(): Promise<unknown> } }
).raw?.ready();
console.log("ready");
