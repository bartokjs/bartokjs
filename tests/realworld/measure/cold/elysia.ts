/* eslint-disable no-console */
// The RealWorld API on Elysia on an empty store, for cold-start.ts: on Bun
// with Bun's own server, on Node with Elysia's adapter for it.
import { createConduitApp } from "../../elysia/app.ts";
import { Conduit } from "../../src/conduit.ts";

const port = Number(process.env.PORT ?? 3000);
const app = createConduitApp(new Conduit(), "a secret").listen(port);

// On Node the server is one of srvx, which Elysia's adapter keeps as `raw`,
// and it is not listening yet.
await (
	app.server as unknown as { raw?: { ready(): Promise<unknown> } }
).raw?.ready();
console.log("ready");
