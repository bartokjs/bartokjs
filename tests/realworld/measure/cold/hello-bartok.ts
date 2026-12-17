/* eslint-disable no-console */
// Two routes on Bartok, for cold-start.ts: what the framework itself costs
// a process that starts. On the server of the runtime that runs it.
import { bartok, json, parseJson, text } from "bartokjs";

const port = Number(process.env.PORT ?? 3000);
const handler = bartok()
	.get("/", () => text("Hello"))
	.post("/echo", parseJson(), (ctx) => json(ctx.body))
	.createHandler();

const { serve } =
	"deno" in process.versions
		? await import("bartokjs/deno")
		: "bun" in process.versions
			? await import("bartokjs/bun")
			: await import("bartokjs/node");
await serve(handler, { port, silent: true, gracefulShutdown: false }).ready;
console.log("ready");
