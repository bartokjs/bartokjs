import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
	BartokResponse,
	FILE,
	json,
	text,
	type FileBody,
	type ResponseBody,
} from "../response.ts";
import { compose } from "../http.ts";
import { createNodeListener } from "./node-listener.ts";

// Whether the stream of "/stream-watched" was read.
let streamRead = false;

const handler = compose().createHandler(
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
			case "/stream-watched":
				return new BartokResponse(
					(async function* () {
						streamRead = true;
						yield new TextEncoder().encode("watched");
					})(),
				);
			case "/sized": {
				const response = text("this is not sent for a HEAD");
				response.headers.set("content-length", "999");
				return request.method === "HEAD" ? response : text("sized");
			}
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
		// No `baseKeys`: the listener says which keys it passes in.
		compose().createHandler((ctx) => handler(ctx)),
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

	test("a HEAD gets the headers of a GET, and no body", async () => {
		for (const path of ["/", "/headers", "/bytes", "/nope"]) {
			const get = await fetch(origin + path);
			const length = (await get.arrayBuffer()).byteLength;
			const head = await fetch(origin + path, { method: "HEAD" });
			expect(head.status).toBe(get.status);
			expect(await head.text()).toBe("");
			expect(head.headers.get("content-type")).toBe(
				get.headers.get("content-type"),
			);
			expect(head.headers.get("content-length")).toBe(String(length));
		}
		const cookies = await fetch(origin + "/headers", { method: "HEAD" });
		expect(cookies.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	test("a HEAD keeps a length that the handler gave", async () => {
		const head = await fetch(origin + "/sized", { method: "HEAD" });
		expect(head.headers.get("content-length")).toBe("999");
		expect(await head.text()).toBe("");
	});

	test("a HEAD does not read a stream", async () => {
		streamRead = false;
		const head = await fetch(origin + "/stream-watched", { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(await head.text()).toBe("");
		expect(head.headers.get("content-length")).toBeNull();
		expect(streamRead).toBe(false);

		expect(await (await fetch(origin + "/stream-watched")).text()).toBe(
			"watched",
		);
		expect(streamRead).toBe(true);

		const fromFetch = await fetch(origin + "/fetch", { method: "HEAD" });
		expect(fromFetch.status).toBe(202);
		expect(fromFetch.headers.get("x-kind")).toBe("fetch");
		expect(await fromFetch.text()).toBe("");
	});

	test("the connection is good for the next request after a HEAD", async () => {
		const answers = await new Promise<string>((resolve, reject) => {
			const socket = connect(port, "127.0.0.1");
			let data = "";
			socket.on("data", (chunk: Buffer) => {
				data += chunk.toString();
				if (data.endsWith("Hi")) {
					socket.end();
					resolve(data);
				}
			});
			socket.on("error", reject);
			socket.write(
				"HEAD / HTTP/1.1\r\nhost: x\r\n\r\nGET / HTTP/1.1\r\nhost: x\r\n\r\n",
			);
		});
		// Two responses, and "Hi" once: the first has no body.
		expect(answers.match(/HTTP\/1\.1 200/g)).toHaveLength(2);
		expect(answers.match(/Hi/g)).toHaveLength(1);
		expect(answers.match(/content-length: 2/gi)).toHaveLength(2);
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

	// What a request says after its response, to something that was given to
	// `waitUntil`. Nothing reads `aborted` before the response is written.
	async function afterResponse(
		lazyAbort: boolean,
		leave: boolean,
	): Promise<{ aborted: boolean; signal: boolean }> {
		const sleep = (ms: number) =>
			new Promise((resolve) => setTimeout(resolve, ms));

		let started = () => {};
		const running = new Promise<void>((resolve) => (started = resolve));
		let say!: (result: { aborted: boolean; signal: boolean }) => void;
		const said = new Promise<{ aborted: boolean; signal: boolean }>(
			(resolve) => (say = resolve),
		);

		const slow = compose().createHandler(async ({ request }) => {
			started();
			await sleep(100);
			request.waitUntil(
				sleep(50).then(() => {
					say({
						aborted: request.aborted,
						signal: request.abortSignal!.aborted,
					});
				}),
			);
			return text("slow");
		});

		const server = createServer(createNodeListener(slow, { lazyAbort }));
		await new Promise<void>((resolve) => server.listen(0, resolve));
		try {
			const socket = connect((server.address() as AddressInfo).port);
			socket.on("error", () => {});
			socket.on("data", () => {});
			socket.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
			await running;
			if (leave) socket.destroy();
			const result = await said;
			socket.destroy();
			return result;
		} finally {
			server.close();
		}
	}

	test.each([true, false])(
		"a client that left before the response is still gone after it (lazyAbort: %s)",
		async (lazyAbort) => {
			expect(await afterResponse(lazyAbort, true)).toEqual({
				aborted: true,
				signal: true,
			});
		},
	);

	test.each([true, false])(
		"a client that stayed has not left after the response (lazyAbort: %s)",
		async (lazyAbort) => {
			expect(await afterResponse(lazyAbort, false)).toEqual({
				aborted: false,
				signal: false,
			});
		},
	);
});

describe("a client that is gone", () => {
	// What the handler is to do for the next request: wait for `go`, and
	// answer with `body`. It says when it has started.
	let go: Promise<void> = Promise.resolve();
	let body: ResponseBody = null;
	let started = () => {};

	const errors: unknown[] = [];
	let server: Server;
	let port: number;

	beforeAll(async () => {
		const waiting = compose().createHandler(async ({ request }) => {
			if (request.path === "/slow") {
				started();
				await go;
				return text("slow");
			}

			if (request.path === "/later") {
				started();
				await go;
			}

			return new BartokResponse(body);
		});
		server = createServer(
			createNodeListener(waiting, {
				onUnhandledError: (error) => errors.push(error),
			}),
		);
		await new Promise<void>((resolve) => server.listen(0, resolve));
		port = (server.address() as AddressInfo).port;
	});

	afterAll(() => {
		server.close();
	});

	const sleep = (ms: number) =>
		new Promise((resolve) => setTimeout(resolve, ms));

	// Sends the requests, and leaves when the handler has started.
	async function leaveAfter(requests: string): Promise<void> {
		const socket = connect(port, "127.0.0.1");
		socket.on("error", () => {});
		const running = new Promise<void>((resolve) => (started = resolve));
		socket.write(requests);
		await running;
		// What the handler returned for a second request is being written.
		await sleep(10);
		socket.destroy();
		// The server has to see it.
		await sleep(30);
	}

	// Each kind of body that is a stream, with what says that it was told.
	const bodies: [string, () => [ResponseBody, () => boolean]][] = [
		[
			"a stream of Node",
			() => {
				const stream = new Readable({ read() {} });
				return [stream, () => stream.destroyed];
			},
		],
		[
			"a web stream",
			() => {
				let cancelled = false;
				const stream = new ReadableStream<Uint8Array>({
					cancel() {
						cancelled = true;
					},
				});
				return [stream, () => cancelled];
			},
		],
		[
			"an iterable",
			() => {
				let returned = false;
				// Its own iterator, as a generator is.
				const iterable: AsyncIterableIterator<Uint8Array> = {
					[Symbol.asyncIterator]: () => iterable,
					next: () => new Promise(() => {}),
					return() {
						returned = true;
						return Promise.resolve({ done: true, value: undefined });
					},
				};
				return [iterable, () => returned];
			},
		],
	];

	describe.each(bodies)("before %s is written", (_name, make) => {
		test("has the body told, and nothing is reported", async () => {
			errors.length = 0;
			let open = () => {};
			go = new Promise((resolve) => (open = resolve));
			const [stream, told] = make();
			body = stream;

			await leaveAfter("GET /later HTTP/1.1\r\nHost: x\r\n\r\n");
			expect(told()).toBe(false);
			open();
			await sleep(30);
			expect(told()).toBe(true);
			expect(errors).toEqual([]);
		});

		// The second of two requests on a connection has no socket until the
		// first is answered. Node 22 does not close its response when the
		// connection goes.
		test("while it waits for the response before it, has the body told", async () => {
			errors.length = 0;
			let open = () => {};
			go = new Promise((resolve) => (open = resolve));
			const [stream, told] = make();
			body = stream;

			await leaveAfter(
				"GET /slow HTTP/1.1\r\nHost: x\r\n\r\n" +
					"GET /now HTTP/1.1\r\nHost: x\r\n\r\n",
			);
			expect(told()).toBe(true);
			open();
			await sleep(30);
			expect(errors).toEqual([]);
		});
	});

	// Left alone, the rejection of a `cancel` ends the process.
	test.each(["HEAD", "GET"])(
		"a body that fails when it is told is reported (%s)",
		async (method) => {
			errors.length = 0;
			let open = () => {};
			go = new Promise((resolve) => (open = resolve));
			body = new ReadableStream<Uint8Array>({
				cancel() {
					throw new Error("cancel failed");
				},
			});

			if (method === "HEAD") {
				open();
				const head = await fetch(`http://127.0.0.1:${port}/now`, {
					method,
				});
				expect(head.status).toBe(200);
			} else {
				await leaveAfter("GET /later HTTP/1.1\r\nHost: x\r\n\r\n");
				open();
			}

			await sleep(30);
			expect(errors).toEqual([new Error("cancel failed")]);
		},
	);

	test("before a file is written does not have the file opened", async () => {
		errors.length = 0;
		let open = () => {};
		go = new Promise((resolve) => (open = resolve));
		// There is no such file: opening it would be reported.
		body = {
			[FILE]: { path: "/no/such/file", start: 0, end: 9, whole: true },
			// eslint-disable-next-line require-yield
			async *[Symbol.asyncIterator]() {
				throw new Error("read as a stream");
			},
		} as FileBody;

		await leaveAfter("GET /later HTTP/1.1\r\nHost: x\r\n\r\n");
		open();
		await sleep(30);
		expect(errors).toEqual([]);
	});
});
