/* eslint-disable no-console */
// The RealWorld API on Fastify on an empty store, for cold-start.ts.
import { createConduitApp } from "../../fastify/app.ts";
import { Conduit } from "../../src/conduit.ts";

const port = Number(process.env.PORT ?? 3000);
const app = createConduitApp(new Conduit(), "a secret");

await app.listen({ port, host: "::" });
console.log("ready");
