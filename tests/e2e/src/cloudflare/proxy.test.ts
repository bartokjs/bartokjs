// `proxy()` in workerd, the runtime of Cloudflare Workers, through
// Miniflare: there the other server is asked with the platform's `fetch`,
// which decodes what it is given.
//
// workerd is the runtime and not the platform: in front of the worker
// stands a worker of Miniflare's, which compresses for the client as
// Cloudflare's edge does, and what the edge adds to a request for another
// server is not seen here.
import { spawn, type ChildProcess } from "node:child_process";
import {
	createServer,
	request,
	type IncomingHttpHeaders,
	type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const PLAIN = "a body that is worth compressing. ".repeat(200);
const GZIPPED = gzipSync(PLAIN);

let child: ChildProcess;
let origin: string;
let other: Server;
let target: string;

beforeAll(async () => {
	other = createServer((req, res) => {
		if (req.url === "/api/compressed") {
			// Whatever was asked for.
			res.writeHead(200, {
				"content-type": "text/plain",
				"content-encoding": "gzip",
				"content-length": GZIPPED.length,
			});
			res.end(GZIPPED);
		} else if (req.url === "/api/cookies") {
			res.writeHead(302, {
				location: "/elsewhere",
				"set-cookie": [
					"a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/",
					"b=2; HttpOnly",
				],
			});
			res.end();
		} else {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				res.setHeader("content-type", "application/json");
				res.end(
					JSON.stringify({
						method: req.method,
						url: req.url,
						headers: req.headers,
						body: Buffer.concat(chunks).toString(),
					}),
				);
			});
		}
	});
	await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
	target = `http://127.0.0.1:${String((other.address() as AddressInfo).port)}`;

	child = spawn(
		"node",
		[new URL("./runner.ts", import.meta.url).pathname, "proxy-worker.ts"],
		{ stdio: ["pipe", "pipe", "inherit"] },
	);

	const port = await new Promise<number>((resolve, reject) => {
		child.stdout!.once("data", (chunk: Buffer) => {
			const found = /port (\d+)/.exec(chunk.toString());
			if (found) resolve(Number(found[1]));
			else reject(new Error(`Unexpected output: ${chunk.toString()}`));
		});
		child.once("exit", (code) => {
			reject(new Error(`The server stopped with code ${String(code)}`));
		});
	});
	origin = `http://127.0.0.1:${String(port)}`;
}, 30_000);

afterAll(async () => {
	other.closeAllConnections();
	other.close();
	if (child.exitCode !== null) return;
	const ended = new Promise((resolve) => child.once("exit", resolve));
	child.stdin!.end();
	await ended;
});

interface Answer {
	status: number;
	headers: IncomingHttpHeaders;
	body: Buffer;
}

// A client that decodes nothing, and names the server to ask.
const ask = (
	path: string,
	asked: {
		method?: string;
		headers?: Record<string, string>;
		body?: string;
		target?: string;
	} = {},
) =>
	new Promise<Answer>((resolve, reject) => {
		const sent = request(
			origin + path,
			{
				method: asked.method ?? "GET",
				headers: { "x-target": asked.target ?? target, ...asked.headers },
			},
			(response) => {
				const chunks: Buffer[] = [];
				response.on("data", (chunk: Buffer) => chunks.push(chunk));
				response.on("end", () =>
					resolve({
						status: response.statusCode!,
						headers: response.headers,
						body: Buffer.concat(chunks),
					}),
				);
			},
		);
		sent.on("error", reject);
		sent.end(asked.body);
	});

const reported = async () =>
	JSON.parse((await ask("/seen")).body.toString()) as string[];

describe("a proxy in workerd", () => {
	test("passes the method, the path, the query, the headers and the body on, and says who asked", async () => {
		const answer = await ask("/api/echo?page=2", {
			method: "POST",
			headers: { "x-mine": "1", "x-forwarded-for": "203.0.113.9" },
			body: "hello there",
		});
		expect(answer.status).toBe(200);

		const echo = JSON.parse(answer.body.toString()) as {
			method: string;
			url: string;
			headers: Record<string, string | undefined>;
			body: string;
		};
		expect(echo.method).toBe("POST");
		expect(echo.url).toBe("/api/echo?page=2");
		expect(echo.body).toBe("hello there");
		expect(echo.headers["x-mine"]).toBe("1");
		expect(echo.headers.host).toBe(new URL(target).host);
		expect(echo.headers["x-forwarded-for"]).toBe("127.0.0.1");
		expect(echo.headers["x-forwarded-host"]).toBe(new URL(origin).host);
		expect(echo.headers["x-forwarded-proto"]).toBe("http");
	});

	test("a compressed body is decoded on the way, and is plain for who takes nothing", async () => {
		const answer = await ask("/api/compressed");

		expect(answer.status).toBe(200);
		expect(answer.headers["content-encoding"]).toBeUndefined();
		expect(answer.body.toString()).toBe(PLAIN);
	});

	test("and compressed again for who takes it, by what stands in front of the worker", async () => {
		const answer = await ask("/api/compressed", {
			headers: { "accept-encoding": "gzip" },
		});

		expect(answer.headers["content-encoding"]).toBe("gzip");
		// Not the length of what the other server sent, which is said of
		// another body.
		expect(answer.headers["content-length"]).toBeUndefined();
		expect(answer.body.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
	});

	test("every set-cookie comes by itself, and a redirect is passed and not followed", async () => {
		const answer = await ask("/api/cookies");

		expect(answer.status).toBe(302);
		expect(answer.headers.location).toBe("/elsewhere");
		expect(answer.headers["set-cookie"]).toEqual([
			"a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/",
			"b=2; HttpOnly",
		]);
	});

	test("a server that is not there is an empty 502, and reported", async () => {
		// A port that nothing listens on: one that was just given back.
		const gone = createServer();
		await new Promise<void>((resolve) => gone.listen(0, "127.0.0.1", resolve));
		const port = (gone.address() as AddressInfo).port;
		await new Promise((resolve) => gone.close(resolve));
		await reported();

		const answer = await ask("/api/x", {
			target: `http://127.0.0.1:${String(port)}`,
		});

		expect(answer.status).toBe(502);
		expect(answer.body.length).toBe(0);
		expect(await reported()).toHaveLength(1);
	});
});
