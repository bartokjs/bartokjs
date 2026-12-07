import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import connect from "connect";
import express from "express";
import { afterAll, describe, expect, test } from "vitest";
import { bartok, json, parseJson, text } from "@bartokjs/bartok";
import { createNodeMiddleware } from "@bartokjs/bartok/node";

// The middleware is for Node's own servers, which Express and Connect are
// made for: on another runtime this would say how well that acts as Node.
const onNode = !("bun" in process.versions) && !("deno" in process.versions);

const app = bartok()
	.get("/", () => text("from Bartok"))
	.get("/where", (ctx) => {
		const { adapter } = ctx.request;
		return json({
			path: ctx.request.path,
			query: ctx.request.queryString,
			original:
				adapter.name === "node-http"
					? (adapter.req as { originalUrl?: string }).originalUrl
					: undefined,
		});
	})
	.get("/missing", () => json({ error: "no such thing" }, { status: 404 }))
	.post("/echo", parseJson(), (ctx) => json({ got: ctx.body }));

const middleware = createNodeMiddleware(app.createHandler());

const servers: Server[] = [];

afterAll(() => {
	for (const server of servers) server.close();
});

async function listen(
	listener: Parameters<Server["on"]>[1] | express.Express | connect.Server,
): Promise<string> {
	const server = await new Promise<Server>((resolve) => {
		const server = (listener as express.Express).listen(0, "127.0.0.1", () =>
			resolve(server),
		);
	});
	servers.push(server);
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe.runIf(onNode)("Bartok as a middleware of Express", () => {
	test("answers its routes and leaves the rest to Express", async () => {
		const server = express();
		server.use(middleware);
		server.get("/express", (_req, res) => {
			res.send("from Express");
		});
		server.delete("/", (_req, res) => {
			res.send("deleted by Express");
		});
		const origin = await listen(server);

		const own = await fetch(origin + "/");
		expect(await own.text()).toBe("from Bartok");
		// Express had the response first: what it put there stays.
		expect(own.headers.get("x-powered-by")).toBe("Express");

		expect(await (await fetch(origin + "/express")).text()).toBe(
			"from Express",
		);

		// A method that the path does not have with Bartok, and has with
		// Express: no 405 gets in its way.
		const deleted = await fetch(origin + "/", { method: "DELETE" });
		expect(await deleted.text()).toBe("deleted by Express");

		// What neither has is Express's to answer.
		const nothing = await fetch(origin + "/nothing");
		expect(nothing.status).toBe(404);
		expect(await nothing.text()).toContain("Cannot GET /nothing");

		// A 404 of a route is that route's answer.
		const missing = await fetch(origin + "/missing");
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ error: "no such thing" });
	});

	test("is typed as a handler of Express", () => {
		const handler: express.RequestHandler = middleware;
		expect(handler).toBe(middleware);
	});

	test("under a path of Express it sees what Express leaves of the path", async () => {
		const server = express();
		server.use("/api", middleware);
		const origin = await listen(server);

		expect(await (await fetch(origin + "/api/where?a=1")).json()).toEqual({
			path: "/where",
			query: "?a=1",
			original: "/api/where?a=1",
		});
		expect(await (await fetch(origin + "/api")).text()).toBe("from Bartok");
		expect((await fetch(origin + "/where")).status).toBe(404);
	});

	test("reads the body when it comes before the body parsers", async () => {
		const server = express();
		server.use(middleware);
		server.use(express.json());
		server.post("/express", (req, res) => {
			res.json({ express: req.body as unknown });
		});
		const origin = await listen(server);
		const init = {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: '{"a":1}',
		};

		expect(await (await fetch(origin + "/echo", init)).json()).toEqual({
			got: { a: 1 },
		});
		// And what it hands on still has its body.
		expect(await (await fetch(origin + "/express", init)).json()).toEqual({
			express: { a: 1 },
		});
	});

	test("after a body parser of Express the body is gone", async () => {
		const reported: unknown[] = [];
		const server = express();
		server.use(express.json());
		server.use(
			createNodeMiddleware(
				app.createHandler({
					onUnhandledError: (error) => reported.push(error),
				}),
			),
		);
		const origin = await listen(server);

		const response = await fetch(origin + "/echo", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: '{"a":1}',
			signal: AbortSignal.timeout(3000),
		});

		// The parser of Express has read it, and a body is read once: put
		// Bartok before the parsers.
		expect(response.status).toBe(500);
		expect(reported).toHaveLength(1);
		expect((reported[0] as Error).message).toContain(
			"cannot read the body of this request, because it was read already",
		);
	});
});

describe.runIf(onNode)("Bartok as a middleware of Connect", () => {
	test("answers its routes and leaves the rest to Connect", async () => {
		const server = connect();
		server.use(middleware);
		server.use("/connect", (_req, res) => {
			res.end("from Connect");
		});
		const origin = await listen(server);

		expect(await (await fetch(origin + "/")).text()).toBe("from Bartok");
		expect(await (await fetch(origin + "/connect")).text()).toBe(
			"from Connect",
		);

		const nothing = await fetch(origin + "/nothing");
		expect(nothing.status).toBe(404);
		expect(await nothing.text()).toContain("Cannot GET /nothing");
	});
});
