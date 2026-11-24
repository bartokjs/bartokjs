import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { BaseContext } from "../request.ts";
import { BartokResponse, compose, json, text } from "../response.ts";
import { createNodeListener } from "./node-listener.ts";

const handler = compose<BaseContext>().createHandler(
	({ request }) => {
		switch (request.path) {
			case "/":
				return text("Hi");
			case "/json":
				return Promise.resolve(request.text(1024)).then((body) =>
					json(JSON.parse(body) as unknown, { status: 201 }),
				);
			case "/headers": {
				const response = text("with headers");
				response.headers.set("x-powered-by", "bartok");
				response.headers.append("set-cookie", "a=1");
				response.headers.append("set-cookie", "b=2");
				return response;
			}
			case "/bad-header": {
				const response = text("never sent");
				response.headers.set("x-ok", "1");
				response.headers.set("x-bad", "line\nbreak");
				return response;
			}
			case "/empty":
				return new BartokResponse(null, { status: 204 });
			case "/bytes":
				return new BartokResponse(new TextEncoder().encode("bytes"));
			case "/stream":
				return new BartokResponse(
					(async function* () {
						yield new TextEncoder().encode("one ");
						yield new TextEncoder().encode("two");
					})(),
				);
			case "/fetch":
				return new Response("from fetch", {
					status: 202,
					headers: { "x-kind": "fetch" },
				});
			case "/where":
				return text(`${request.adapter.name} ${request.path}`);
			default:
				return text("Not Found", { status: 404 });
		}
	},
	{ baseKeys: ["request"] },
);

describe.each([
	["with a prepared context", handler],
	[
		"with a plain call",
		// No `baseKeys`, so the listener cannot fill a context in place.
		compose<BaseContext>().createHandler((ctx) => handler(ctx)),
	],
])("createNodeListener %s", (_name, h) => {
	const errors: unknown[] = [];
	let server: Server;
	let origin: string;
	let port: number;

	beforeAll(async () => {
		server = createServer(
			createNodeListener(h, {
				onUnhandledError(error) {
					errors.push(error);
				},
			}),
		);
		await new Promise<void>((resolve) => server.listen(0, resolve));
		port = (server.address() as AddressInfo).port;
		origin = `http://127.0.0.1:${port}`;
	});

	afterAll(() => {
		server.close();
	});

	test("writes a text response with its content type", async () => {
		const response = await fetch(origin + "/");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
		expect(await response.text()).toBe("Hi");
	});

	test("reads a body and writes JSON", async () => {
		const response = await fetch(origin + "/json", {
			method: "POST",
			body: JSON.stringify({ hello: "world" }),
		});
		expect(response.status).toBe(201);
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(await response.json()).toEqual({ hello: "world" });
	});

	test("writes headers, with each cookie on its own line", async () => {
		const response = await fetch(origin + "/headers");
		expect(response.headers.get("x-powered-by")).toBe("bartok");
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	test("a header the platform refuses becomes a bare 500 and is reported", async () => {
		errors.length = 0;
		const response = await fetch(origin + "/bad-header");
		expect(response.status).toBe(500);
		expect(await response.text()).toBe("");
		expect(response.headers.get("x-ok")).toBeNull();
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain("x-bad");
	});

	test("writes an empty response", async () => {
		const response = await fetch(origin + "/empty");
		expect(response.status).toBe(204);
		expect(await response.text()).toBe("");
	});

	test("writes bytes and streams", async () => {
		expect(await (await fetch(origin + "/bytes")).text()).toBe("bytes");
		expect(await (await fetch(origin + "/stream")).text()).toBe("one two");
	});

	test("writes a Fetch Response", async () => {
		const response = await fetch(origin + "/fetch");
		expect(response.status).toBe(202);
		expect(response.headers.get("x-kind")).toBe("fetch");
		expect(await response.text()).toBe("from fetch");
	});

	test("routes on the canonical path", async () => {
		const response = await fetch(origin + "/a/../where");
		expect(await response.text()).toBe("node-http /where");
	});

	test("answers a bad request line with 400", async () => {
		const status = await new Promise<string>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					"GET /a#frag HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
				);
			});
			let data = "";
			socket.on("data", (chunk) => (data += String(chunk)));
			socket.on("close", () => resolve(data.split("\r\n")[0] ?? ""));
		});
		expect(status).toBe("HTTP/1.1 400 Bad Request");
	});
});

describe("createNodeListener with defer", () => {
	let server: Server;
	let origin: string;

	beforeAll(async () => {
		server = createServer(createNodeListener(handler, { defer: true }));
		await new Promise<void>((resolve) => server.listen(0, resolve));
		origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterAll(() => {
		server.close();
	});

	test("answers as it does without it", async () => {
		const response = await fetch(origin + "/");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("Hi");
	});

	test("the body can still be read after the wait", async () => {
		const response = await fetch(origin + "/json", {
			method: "POST",
			body: JSON.stringify({ hello: "world" }),
		});
		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({ hello: "world" });
	});

	test("the handler runs after the request event, not during it", async () => {
		const order: string[] = [];
		const listener = createNodeListener(
			compose<BaseContext>().createHandler(() => {
				order.push("handler");
				return text("ok");
			}),
			{ defer: true },
		);
		const probe = createServer((req, res) => {
			listener(req, res);
			order.push("after listener");
		});
		await new Promise<void>((resolve) => probe.listen(0, resolve));
		try {
			const port = (probe.address() as AddressInfo).port;
			await (await fetch(`http://127.0.0.1:${port}/`)).text();
		} finally {
			probe.close();
		}
		expect(order).toEqual(["after listener", "handler"]);
	});
});

describe("createNodeListener with lazyAbort", () => {
	async function errorListeners(lazyAbort: boolean): Promise<number> {
		let count = -1;
		const listener = createNodeListener(handler, { lazyAbort });
		const server = createServer((req, res) => {
			listener(req, res);
			count = res.listenerCount("error");
		});
		await new Promise<void>((resolve) => server.listen(0, resolve));
		try {
			const port = (server.address() as AddressInfo).port;
			const response = await fetch(`http://127.0.0.1:${port}/`);
			expect(await response.text()).toBe("Hi");
		} finally {
			server.close();
		}

		return count;
	}

	test("attaches no listener to the response", async () => {
		expect(await errorListeners(true)).toBe(0);
	});

	test("without it, one is attached", async () => {
		expect(await errorListeners(false)).toBe(1);
	});
});
