// The middleware that was written for Express and Connect, as the middleware
// of `serve()` on Node: what people reach for first, each as it comes from
// its package. Compression has a file of its own (compression.test.ts).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { connect, type IncomingHttpHeaders } from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGunzip } from "node:zlib";
import compression from "compression";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { createProxyMiddleware } from "http-proxy-middleware";
import morgan from "morgan";
import serveStatic from "serve-static";
import { afterAll, describe, expect, test } from "vitest";
import { bartok, BartokResponse, json, text } from "@bartokjs/bartok";
import {
	serve,
	type NodeServerOptions,
	type Server,
	type ServerOptions,
} from "@bartokjs/bartok/node";

// See express.test.ts.
const onNode = !("bun" in process.versions) && !("deno" in process.versions);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

const LARGE = "0123456789".repeat(10_000);

const dir = mkdtempSync(join(tmpdir(), "bartok-middleware-"));
writeFileSync(join(dir, "taken.txt"), "the file of the folder");
writeFileSync(join(dir, "page.html"), "<h1>a page</h1>");

let asked = 0;
const reported: unknown[] = [];

const app = bartok()
	.get("/", () => {
		asked++;
		return text("from the app");
	})
	.get("/large", () => text(LARGE))
	.get("/taken.txt", () => text("the route of the app"))
	.get(
		"/pieces",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("one ");
					await sleep(100);
					yield encode("two");
				})(),
				{ headers: { "content-type": "text/plain" } },
			),
	);

const servers: Server[] = [];

afterAll(async () => {
	await Promise.all(servers.map((server) => server.close({ force: true })));
	rmSync(dir, { recursive: true, force: true });
});

// `platform` is the third argument of `serve()`, where the middleware of
// Node are given.
async function listen(
	platform: NodeServerOptions,
	served: Parameters<typeof serve>[0] = app,
	options: ServerOptions = {},
): Promise<string> {
	const server = serve(
		served,
		{
			hostname: "127.0.0.1",
			port: 0,
			silent: true,
			gracefulShutdown: false,
			onUnhandledError: (error) => void reported.push(error),
			...options,
		},
		platform,
	);
	servers.push(server);
	await server.ready;
	return `http://127.0.0.1:${String(server.address!.port)}`;
}

describe.runIf(onNode)("helmet", () => {
	test("its headers are on what the app answers, whole or in pieces, and on its plain 404", async () => {
		const origin = await listen({ middleware: [helmet()] });

		for (const [path, status] of [
			["/", 200],
			["/pieces", 200],
			["/nothing", 404],
		] as const) {
			const response = await fetch(origin + path);
			await response.text();

			expect(response.status).toBe(status);
			expect(response.headers.get("x-content-type-options")).toBe("nosniff");
			expect(response.headers.get("content-security-policy")).toContain(
				"default-src 'self'",
			);
			expect(response.headers.get("strict-transport-security")).toContain(
				"max-age=",
			);
		}
	});
});

describe.runIf(onNode)("morgan", () => {
	test("writes a line for each request, with the status that was sent", async () => {
		const lines: string[] = [];
		const origin = await listen({
			middleware: [
				morgan(":method :url :status :res[content-length]", {
					stream: { write: (line) => void lines.push(line.trim()) },
				}),
			],
		});

		await (await fetch(origin + "/")).text();
		await (await fetch(origin + "/pieces")).text();
		await (await fetch(origin + "/nothing")).text();

		await expect.poll(() => lines.length).toBe(3);
		// It asks the response for the header of the length, which Bartok
		// leaves to Node: so the length is not in the line.
		expect(lines).toEqual([
			"GET / 200 -",
			"GET /pieces 200 -",
			"GET /nothing 404 -",
		]);
	});
});

describe.runIf(onNode)("express-rate-limit", () => {
	test("by itself it asks for what only Express has, and fails", async () => {
		const origin = await listen({
			middleware: [rateLimit({ windowMs: 60_000, limit: 1, validate: false })],
		});

		expect((await fetch(origin + "/")).status).toBe(200);

		// Over the limit it answers with `response.status()`, which is
		// Express's.
		reported.length = 0;
		const response = await fetch(origin + "/");
		expect(response.status).toBe(500);
		expect(String(reported[0])).toContain("response.status is not a function");
	});

	test("inside an app of Express, which is a middleware, it limits", async () => {
		const limits = express();
		limits.disable("x-powered-by");
		limits.use(rateLimit({ windowMs: 60_000, limit: 2 }));

		const origin = await listen({ middleware: [limits] });
		reported.length = 0;
		asked = 0;

		for (const remaining of ["1", "0"]) {
			const response = await fetch(origin + "/");
			expect(response.status).toBe(200);
			expect(await response.text()).toBe("from the app");
			expect(response.headers.get("x-ratelimit-remaining")).toBe(remaining);
			// Express says nothing of itself on what the app answers.
			expect(response.headers.has("x-powered-by")).toBe(false);
		}

		const response = await fetch(origin + "/");
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("60");
		expect(await response.text()).toContain("Too many requests");

		expect(asked).toBe(2);
		expect(reported).toEqual([]);
	});
});

describe.runIf(onNode)("serve-static, after the app", () => {
	const after = () => listen({ middleware: { after: [serveStatic(dir)] } });

	test("serves a file for what no route takes, with its own headers", async () => {
		const response = await fetch((await after()) + "/page.html");

		expect(response.status).toBe(200);
		expect(await response.text()).toBe("<h1>a page</h1>");
		expect(response.headers.get("content-type")).toBe(
			"text/html; charset=utf-8",
		);
		expect(response.headers.has("etag")).toBe(true);
	});

	test("and a part of it, and nothing when the client has it", async () => {
		const origin = await after();

		const part = await fetch(origin + "/page.html", {
			headers: { range: "bytes=0-3" },
		});
		expect(part.status).toBe(206);
		expect(await part.text()).toBe("<h1>");
		expect(part.headers.get("content-range")).toBe("bytes 0-3/15");

		const whole = await fetch(origin + "/page.html");
		await whole.text();
		// Not with `fetch`, which says `cache-control: no-cache` with a
		// condition of its caller's, and that asks for the file again.
		const again = await new Promise<number | undefined>((resolve, reject) => {
			http
				.get(
					origin + "/page.html",
					{ headers: { "if-none-match": whole.headers.get("etag")! } },
					(response) => {
						response.resume();
						resolve(response.statusCode);
					},
				)
				.on("error", reject);
		});
		expect(again).toBe(304);
	});

	test("a route of the app comes before a file of the same name", async () => {
		const response = await fetch((await after()) + "/taken.txt");
		expect(await response.text()).toBe("the route of the app");
	});

	test("what is neither is the plain 404 of the app", async () => {
		const response = await fetch((await after()) + "/nothing.txt");

		expect(response.status).toBe(404);
		expect(await response.text()).toBe("");
	});
});

describe.runIf(onNode)("http-proxy-middleware, after the app", () => {
	const upstream = bartok()
		.get("/legacy/thing", () => json({ from: "upstream" }))
		.post("/legacy/echo", async ({ request }) =>
			json({ got: await request.text(1024) }),
		);

	const proxied = async () =>
		listen({
			middleware: {
				after: [
					createProxyMiddleware({
						target: await listen({}, upstream),
						pathFilter: "/legacy",
					}),
				],
			},
		});

	test("what no route takes goes to another server, with its body", async () => {
		const origin = await proxied();

		const got = await fetch(origin + "/legacy/thing");
		expect(got.status).toBe(200);
		expect(await got.json()).toEqual({ from: "upstream" });

		// No route took the request, so nothing read its body.
		const posted = await fetch(origin + "/legacy/echo", {
			method: "POST",
			body: "a body for upstream",
		});
		expect(await posted.json()).toEqual({ got: "a body for upstream" });
	});

	test("the other server's 404 is the answer, and the app's own for the rest", async () => {
		const origin = await proxied();

		expect((await fetch(origin + "/legacy/nothing")).status).toBe(404);
		expect((await fetch(origin + "/elsewhere")).status).toBe(404);
		expect(await (await fetch(origin + "/")).text()).toBe("from the app");
	});
});

describe.runIf(onNode)("on a server of HTTP/2", () => {
	interface Answer {
		headers: IncomingHttpHeaders;
		body: string;
		// When each piece of the body came, in ms after the request.
		times: number[];
	}

	test("morgan, helmet and compression do what they do over HTTP/1.1", async () => {
		const lines: string[] = [];
		const origin = await listen(
			{
				middleware: [
					morgan(":method :url :status", {
						stream: { write: (line) => void lines.push(line.trim()) },
					}),
					helmet(),
					compression(),
				],
			},
			app,
			{ http2: true },
		);
		reported.length = 0;

		const client = connect(origin);
		const get = (path: string, gzip: boolean) =>
			new Promise<Answer>((resolve, reject) => {
				const request = client.request({
					":path": path,
					...(gzip && { "accept-encoding": "gzip" }),
				});
				const start = performance.now();
				const answer: Answer = { headers: {}, body: "", times: [] };
				request.on("response", (headers) => (answer.headers = headers));

				const decoded = gzip ? request.pipe(createGunzip()) : request;
				decoded.on("data", (chunk: Buffer) => {
					answer.body += chunk.toString();
					answer.times.push(performance.now() - start);
				});
				decoded.on("end", () => resolve(answer));
				decoded.on("error", reject);
				request.on("error", reject);
				request.end();
			});

		try {
			const large = await get("/large", true);
			expect(large.headers[":status"]).toBe(200);
			expect(large.headers["content-encoding"]).toBe("gzip");
			expect(large.headers["x-content-type-options"]).toBe("nosniff");
			expect(large.body).toBe(LARGE);

			// A body in pieces is flushed after each: the first is there
			// long before the second is made.
			const pieces = await get("/pieces", true);
			expect(pieces.headers["content-encoding"]).toBe("gzip");
			expect(pieces.body).toBe("one two");
			expect(pieces.times[0]).toBeLessThan(80);

			const nothing = await get("/nothing", false);
			expect(nothing.headers[":status"]).toBe(404);
			expect(nothing.headers["x-content-type-options"]).toBe("nosniff");
		} finally {
			client.close();
		}

		await expect.poll(() => lines.length).toBe(3);
		expect(lines).toEqual([
			"GET /large 200",
			"GET /pieces 200",
			"GET /nothing 404",
		]);
		expect(reported).toEqual([]);
	});
});
