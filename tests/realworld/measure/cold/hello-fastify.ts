/* eslint-disable no-console */
// Two routes on Fastify, for cold-start.ts: what the framework itself costs
// a process that starts.
import Fastify from "fastify";

const port = Number(process.env.PORT ?? 3000);
const app = Fastify();
app.get("/", () => "Hello");
app.post("/echo", (request) => request.body);

await app.listen({ port, host: "::" });
console.log("ready");
