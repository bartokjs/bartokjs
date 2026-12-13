/* eslint-disable no-console */
// The RealWorld API on Bartok on an empty store, for cold-start.ts: on the
// server of the runtime that runs it, with Bartok's adapter for it.
import { Conduit } from "../../src/conduit.ts";
import { createConduitHandler } from "../../src/server.ts";

const port = Number(process.env.PORT ?? 3000);
const handler = createConduitHandler(new Conduit(), "a secret");

const { serve } =
	"deno" in process.versions
		? await import("@bartokjs/bartok/deno")
		: "bun" in process.versions
			? await import("@bartokjs/bartok/bun")
			: await import("@bartokjs/bartok/node");
await serve(handler, { port, silent: true, gracefulShutdown: false }).ready;
console.log("ready");
