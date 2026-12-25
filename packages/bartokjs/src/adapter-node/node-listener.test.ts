import { createServer, type Server } from "node:http";
import {
	connect as connectHttp2,
	constants,
	createServer as createHttp2Server,
	type ClientHttp2Session,
	type Http2Server,
} from "node:http2";
import type { AddressInfo, Socket } from "node:net";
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
import { chain } from "../http.ts";
import { RequestAbortedError } from "../request.ts";
import { createNodeListener } from "./node-listener.ts";

// Whether the stream of "/stream-watched" was read.
let streamRead = false;

// A response with a body that is going to fail, and what a response that
// was not sent must not leave behind.
// For a test whose client leaves: gives what waits until the server has no
// connection left, and a turn of the loop more for what hears of that. A
// wait of so many milliseconds is over before the server has seen
// anything, when one turn of the loop takes that long.
function connectionsOf(server: Server): () => Promise<void> {
	const open = new Set<Socket>();
	server.on("connection", (socket) => {
		open.add(socket);
		socket.once("close", () => open.delete(socket));
	});

	return async () => {
		do {
			await new Promise((resolve) => setImmediate(resolve));
		} while (open.size > 0);
		await new Promise((resolve) => setImmediate(resolve));
	};
}

function failing(body: AsyncIterable<Uint8Array>): BartokResponse {
	const response = new BartokResponse(body, { status: 201 });
	response.headers.set("x-ok", "1");
	response.headers.set("content-length", "100");
	return response;
}

const handler = chain().createHandler(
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
			case "/bad-header-late": {
				const response = text("never sent");
				response.headers.set("x-ok", "1");
				response.headers.set("x-bad", "line\nbreak");
				return Promise.resolve(response);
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
			case "/fails-first/iterable":
				return failing(
					// eslint-disable-next-line require-yield
					(async function* (): AsyncGenerator<Uint8Array> {
						await Promise.resolve();
						throw new Error("failed before the first chunk");
					})(),
				);
			case "/fails-first/readable":
				return failing(
					new Readable({
						read() {
							this.destroy(new Error("failed before the first chunk"));
						},
					}),
				);
			case "/fails-first/web-stream":
				return failing(
					new ReadableStream<Uint8Array>({
						pull() {
							throw new Error("failed before the first chunk");
						},
					}) as unknown as AsyncIterable<Uint8Array>,
				);
			case "/over/failed": {
				const stream = new Readable({ read() {} });
				stream.on("error", () => {});
				stream.destroy(new Error("failed before it was asked for"));
				return failing(stream);
			}
			case "/over/destroyed": {
				const stream = new Readable({ read() {} });
				stream.destroy();
				return failing(stream);
			}
			case "/over/read": {
				const stream = Readable.from(["read "]);
				return (async () => {
					let read = "";
					for await (const chunk of stream) read += String(chunk);
					const response = new BartokResponse(stream);
					response.headers.set("x-read", read);
					return response;
				})();
			}
			case "/destroyed-later": {
				let sent = false;
				return failing(
					new Readable({
						read() {
							if (sent) {
								setTimeout(() => this.destroy(), 20);
							} else {
								sent = true;
								this.push("the first chunk");
							}
						},
					}),
				);
			}
			case "/fails-later":
				return failing(
					(async function* () {
						yield new TextEncoder().encode("the first chunk");
						await new Promise((resolve) => setTimeout(resolve, 20));
						throw new Error("failed after the first chunk");
					})(),
				);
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
		chain().createHandler((ctx) => handler(ctx)),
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
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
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

	test("so does one of a response that was waited for", async () => {
		errors.length = 0;
		const response = await fetch(origin + "/bad-header-late");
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

	test.each(["iterable", "readable", "web-stream"])(
		"a body that fails before its first chunk is a bare 500, and reported (%s)",
		async (kind) => {
			errors.length = 0;
			// The next request on the connection is answered: nothing of the
			// first was sent that the 500 would have to follow.
			const answers = await new Promise<string>((resolve, reject) => {
				const socket = connect(port, "127.0.0.1", () => {
					socket.write(
						`GET /fails-first/${kind} HTTP/1.1\r\nHost: x\r\n\r\n` +
							"GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
					);
				});
				let data = "";
				socket.on("data", (chunk) => (data += String(chunk)));
				socket.on("close", () => resolve(data));
				socket.on("error", reject);
			});

			expect(answers.startsWith("HTTP/1.1 500 Internal Server Error\r\n")).toBe(
				true,
			);
			expect(answers).not.toContain("x-ok");
			expect(answers).toMatch(/content-length: 0\r\n/i);
			expect(answers.endsWith("\r\n\r\nHi")).toBe(true);
			expect(errors).toHaveLength(1);
			expect(String(errors[0])).toContain("failed before the first chunk");
		},
	);

	test("a body that fails after its first chunk takes the connection with it, and is reported", async () => {
		errors.length = 0;
		const answer = await new Promise<string>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					"GET /fails-later HTTP/1.1\r\nHost: x\r\n\r\n" +
						"GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
				);
			});
			let data = "";
			socket.on("data", (chunk) => (data += String(chunk)));
			socket.on("close", () => resolve(data));
			// A connection that the server breaks may be reset.
			socket.on("error", () => {});
		});

		await new Promise((resolve) => setTimeout(resolve, 20));

		// The status was sent, so there is no 500, and no second response
		// that a client would read as the rest of the body.
		expect(answer.startsWith("HTTP/1.1 201 Created\r\n")).toBe(true);
		expect(answer.endsWith("the first chunk")).toBe(true);
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain("failed after the first chunk");
	});

	// A pipeline finds these out by itself, and a pipe does not.
	describe("a stream that is over before it is sent", () => {
		test("with an error is a bare 500, with that error reported", async () => {
			errors.length = 0;
			const response = await fetch(origin + "/over/failed");
			expect(response.status).toBe(500);
			expect(response.headers.get("x-ok")).toBeNull();
			expect(await response.text()).toBe("");
			expect(errors).toEqual([new Error("failed before it was asked for")]);
		});

		test("destroyed with none is a bare 500, and that is reported", async () => {
			errors.length = 0;
			const response = await fetch(origin + "/over/destroyed");
			expect(response.status).toBe(500);
			expect(await response.text()).toBe("");
			expect(errors).toHaveLength(1);
			expect(String(errors[0])).toContain("destroyed before it was sent");
		});

		test("read to its end is a response with nothing in it", async () => {
			errors.length = 0;
			const response = await fetch(origin + "/over/read");
			expect(response.status).toBe(200);
			expect(response.headers.get("x-read")).toBe("read ");
			expect(await response.text()).toBe("");
			expect(errors).toEqual([]);
		});
	});

	test("a stream that is destroyed with no error before its end takes the connection with it", async () => {
		errors.length = 0;
		const answer = await new Promise<string>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write("GET /destroyed-later HTTP/1.1\r\nHost: x\r\n\r\n");
			});
			let data = "";
			socket.on("data", (chunk) => (data += String(chunk)));
			socket.on("close", () => resolve(data));
			socket.on("error", () => {});
		});

		// It does not wait without end for what is not coming.
		expect(answer.startsWith("HTTP/1.1 201 Created\r\n")).toBe(true);
		expect(answer.endsWith("the first chunk")).toBe(true);
		expect(errors).toEqual([]);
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

// Listeners for every request cost about 2 percent under load.
describe("createNodeListener and a client that disconnects", () => {
	async function errorListeners(): Promise<number> {
		let count = -1;
		const listener = createNodeListener(handler);
		const server = createServer((req, res) => {
			listener(req, res);
			count = res.listenerCount("error");
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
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
		expect(await errorListeners()).toBe(0);
	});

	// What a request says after its response, to something that was given to
	// `waitUntil`. Nothing reads `aborted` before the response is written.
	async function afterResponse(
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

		const slow = chain().createHandler(async ({ request }) => {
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

		const server = createServer(createNodeListener(slow));
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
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

	test("a client that left before the response is still gone after it", async () => {
		expect(await afterResponse(true)).toEqual({
			aborted: true,
			signal: true,
		});
	});

	test("a client that stayed has not left after the response", async () => {
		expect(await afterResponse(false)).toEqual({
			aborted: false,
			signal: false,
		});
	});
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
	let gone: () => Promise<void>;

	beforeAll(async () => {
		const waiting = chain().createHandler(async ({ request }) => {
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
		gone = connectionsOf(server);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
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
		await gone();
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

describe("on HTTP/2", () => {
	let server: Http2Server;
	let session: ClientHttp2Session;
	const errors: unknown[] = [];

	beforeAll(async () => {
		server = createHttp2Server(
			createNodeListener(handler, {
				onUnhandledError: (error) => errors.push(error),
			}),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const { port } = server.address() as AddressInfo;
		session = connectHttp2(`http://127.0.0.1:${port}`);
	});

	afterAll(() => {
		session.close();
		server.close();
	});

	// The headers and the body of the answer to a GET.
	function get(
		path: string,
	): Promise<{ headers: Record<string, unknown>; body: string }> {
		return new Promise((resolve, reject) => {
			const stream = session.request({ ":path": path });
			let headers: Record<string, unknown> = {};
			let body = "";
			stream.setEncoding("utf8");
			stream.on("response", (received) => (headers = { ...received }));
			stream.on("data", (chunk: string) => (body += chunk));
			stream.on("end", () => resolve({ headers, body }));
			stream.on("error", reject);
			stream.end();
		});
	}

	test("a response is written with its headers", async () => {
		const { headers, body } = await get("/headers");
		expect(headers[":status"]).toBe(200);
		expect(headers["x-powered-by"]).toBe("bartok");
		expect(headers["set-cookie"]).toEqual(["a=1", "b=2"]);
		expect(body).toBe("with headers");
		expect(errors).toEqual([]);
	});

	test("a Fetch Response is written", async () => {
		const { headers, body } = await get("/fetch");
		expect(headers[":status"]).toBe(202);
		expect(headers["x-kind"]).toBe("fetch");
		expect(body).toBe("from fetch");
		expect(errors).toEqual([]);
	});

	test("a header that cannot be sent is a 500, as on HTTP/1, and not a response without it", async () => {
		const { headers, body } = await get("/bad-header");
		expect(headers[":status"]).toBe(500);
		expect(headers["x-ok"]).toBeUndefined();
		expect(headers["x-bad"]).toBeUndefined();
		expect(body).toBe("");
		expect(errors).toHaveLength(1);
		expect((errors[0] as { code?: string }).code).toBe("ERR_INVALID_CHAR");

		// The session goes on.
		expect((await get("/")).body).toBe("Hi");
	});
});

// A client of HTTP/2 that resets its stream while the body is sent. Node's
// request then ends as a whole one does, with the part that arrived.
describe("a body over HTTP/2 that the client breaks off", () => {
	const seen: string[] = [];

	const reading = chain()
		.afterSerialization((response) => {
			seen.push(`status ${response.status}`);
		})
		.onError((error) => {
			seen.push(error instanceof RequestAbortedError ? "aborted" : "another");
		})
		.createHandler(async ({ request }) => {
			if (request.path === "/text") return text(await request.text(0));

			let length = 0;
			for await (const chunk of request.stream) length += chunk.byteLength;
			return text(String(length));
		});

	test.each(["/text", "/stream"])(
		"the read of %s fails, and nothing is reported",
		async (path) => {
			seen.length = 0;
			const reported: unknown[] = [];
			const server = createHttp2Server(
				createNodeListener(reading, {
					onUnhandledError: (error) => reported.push(error),
				}),
			);
			await new Promise<void>((resolve) =>
				server.listen(0, "127.0.0.1", resolve),
			);
			const { port } = server.address() as AddressInfo;
			const session = connectHttp2(`http://127.0.0.1:${port}`);
			session.on("error", () => {});

			try {
				const stream = session.request({
					":method": "POST",
					":path": path,
					"content-length": "100",
				});
				stream.on("error", () => {});
				await new Promise((resolve) => stream.write("hello", resolve));
				await new Promise((resolve) => setTimeout(resolve, 30));
				stream.close(constants.NGHTTP2_CANCEL);

				for (let waited = 0; waited < 300 && seen.length < 2; waited++) {
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
				expect(seen).toEqual(["aborted", "status 499"]);
				expect(reported).toEqual([]);
			} finally {
				session.destroy();
				server.close();
			}
		},
	);

	test("a body that arrived whole aborts nothing when its stream closes", async () => {
		let signal: AbortSignal | undefined;
		const server = createHttp2Server(
			createNodeListener(
				chain().createHandler(async ({ request }) => {
					signal = request.abortSignal;
					return text(await request.text(0));
				}),
			),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const { port } = server.address() as AddressInfo;
		const session = connectHttp2(`http://127.0.0.1:${port}`);

		try {
			const stream = session.request({ ":method": "POST", ":path": "/" });
			stream.end("hello");
			let body = "";
			for await (const chunk of stream) body += String(chunk);
			await new Promise((resolve) => setTimeout(resolve, 30));

			expect(body).toBe("hello");
			expect(signal!.aborted).toBe(false);
		} finally {
			session.destroy();
			server.close();
		}
	});
});

// The body of a Fetch `Response` is a stream, whatever it was made of.
describe("a Fetch Response", () => {
	const encode = (value: string) => new TextEncoder().encode(value);
	const sleep = (ms: number) =>
		new Promise((resolve) => setTimeout(resolve, ms));

	// What the stream of the next response waits for before it goes on, and
	// whether its source was told that nobody reads it.
	let go: Promise<void> = Promise.resolve();
	let cancelled: unknown;

	const errors: unknown[] = [];
	let server: Server;
	let origin: string;
	let port: number;
	let gone: () => Promise<void>;

	// A stream that gives the chunks, waiting for `go` after the first.
	const streamOf = (...chunks: string[]) => {
		let index = 0;
		return new ReadableStream<Uint8Array>({
			async pull(controller) {
				if (index > 0) await go;
				if (index < chunks.length) controller.enqueue(encode(chunks[index++]!));
				else controller.close();
			},
			cancel(reason) {
				cancelled = reason ?? true;
			},
		});
	};

	beforeAll(async () => {
		const answering = chain().createHandler(({ request }) => {
			switch (request.path) {
				case "/string":
					return new Response("made of a string", {
						status: 201,
						headers: { "x-kind": "fetch" },
					});
				case "/bytes":
					return new Response(encode("made of bytes"));
				case "/json":
					return Response.json({ made: "of JSON" });
				case "/large":
					return new Response("x".repeat(1024 * 1024));
				case "/empty-string":
					return new Response("");
				case "/none":
					return new Response(null, { status: 204 });
				case "/chunks":
					return new Response(streamOf("one ", "two ", "three"));
				case "/one-chunk-stream":
					return new Response(streamOf("alone"));
				case "/fails-at-once":
					return new Response(
						new ReadableStream<Uint8Array>({
							pull() {
								throw new Error("failed before the first chunk");
							},
						}),
						{ status: 201, headers: { "x-ok": "1" } },
					);
				case "/fails-with-its-first": {
					let first = true;
					return new Response(
						new ReadableStream<Uint8Array>({
							pull(controller) {
								if (first) {
									first = false;
									controller.enqueue(encode("one"));
								} else {
									throw new Error("failed with the first chunk");
								}
							},
						}),
						{ status: 201, headers: { "x-ok": "1" } },
					);
				}
				case "/fails-later": {
					let first = true;
					return new Response(
						new ReadableStream<Uint8Array>({
							async pull(controller) {
								if (first) {
									first = false;
									controller.enqueue(encode("one"));
								} else {
									await go;
									throw new Error("failed after the first chunk");
								}
							},
						}),
					);
				}
				case "/cancel-fails":
					return new Response(
						new ReadableStream<Uint8Array>({
							async pull(controller) {
								controller.enqueue(encode("one "));
								await go;
							},
							cancel() {
								throw new Error("failed when it was told");
							},
						}),
					);
				case "/read-already": {
					const response = new Response("read by the handler");
					return response.text().then(() => response);
				}
				default:
					return new Response(null, { status: 404 });
			}
		});

		server = createServer(
			createNodeListener(answering, {
				onUnhandledError: (error) => errors.push(error),
			}),
		);
		gone = connectionsOf(server);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		port = (server.address() as AddressInfo).port;
		origin = `http://127.0.0.1:${port}`;
	});

	afterAll(() => {
		server.close();
	});

	test.each([
		["a string", "/string", "made of a string"],
		["bytes", "/bytes", "made of bytes"],
		["JSON", "/json", '{"made":"of JSON"}'],
	])("made of %s is sent whole, with its length", async (_name, path, body) => {
		const response = await fetch(origin + path);

		expect(response.headers.get("content-length")).toBe(String(body.length));
		expect(response.headers.get("transfer-encoding")).toBeNull();
		expect(await response.text()).toBe(body);
	});

	test("has its status and its headers", async () => {
		const response = await fetch(origin + "/string");

		expect(response.status).toBe(201);
		expect(response.headers.get("x-kind")).toBe("fetch");
		expect(response.headers.get("content-type")).toBe(
			"text/plain;charset=UTF-8",
		);
	});

	test("a large body is sent whole too", async () => {
		const response = await fetch(origin + "/large");

		expect(response.headers.get("content-length")).toBe(String(1024 * 1024));
		expect(await response.text()).toHaveLength(1024 * 1024);
	});

	test("an empty body and no body are sent as nothing", async () => {
		const empty = await fetch(origin + "/empty-string");
		expect(empty.status).toBe(200);
		expect(empty.headers.get("content-length")).toBe("0");
		expect(await empty.text()).toBe("");

		const none = await fetch(origin + "/none");
		expect(none.status).toBe(204);
		expect(await none.text()).toBe("");
	});

	test("a stream is sent as one, and its first chunk does not wait for the rest", async () => {
		let open = () => {};
		go = new Promise((resolve) => (open = resolve));

		const response = await fetch(origin + "/chunks");
		expect(response.headers.get("content-length")).toBeNull();

		const reader = response.body!.getReader();
		const first = await reader.read();
		expect(new TextDecoder().decode(first.value)).toBe("one ");

		open();
		let rest = "";
		for (;;) {
			const next = await reader.read();
			if (next.done) break;
			rest += new TextDecoder().decode(next.value);
		}
		expect(rest).toBe("two three");
	});

	test("so does the only chunk of a stream that is slow to end", async () => {
		let open = () => {};
		go = new Promise((resolve) => (open = resolve));

		const response = await fetch(origin + "/one-chunk-stream");
		const reader = response.body!.getReader();
		const first = await reader.read();
		expect(new TextDecoder().decode(first.value)).toBe("alone");

		open();
		expect((await reader.read()).done).toBe(true);
	});

	test.each([
		["before its first chunk", "/fails-at-once", "before the first chunk"],
		[
			"with its first chunk, of which nothing was sent",
			"/fails-with-its-first",
			"with the first chunk",
		],
	])(
		"a body that fails %s is a bare 500, and reported",
		async (_name, path, message) => {
			errors.length = 0;
			const response = await fetch(origin + path);

			expect(response.status).toBe(500);
			expect(response.headers.get("x-ok")).toBeNull();
			expect(await response.text()).toBe("");
			expect(errors).toHaveLength(1);
			expect(String(errors[0])).toContain(message);
		},
	);

	test("a body that fails after its first chunk was sent takes the connection with it", async () => {
		errors.length = 0;
		let open = () => {};
		go = new Promise((resolve) => (open = resolve));

		const response = await fetch(origin + "/fails-later");
		const reader = response.body!.getReader();
		expect(new TextDecoder().decode((await reader.read()).value)).toBe("one");

		open();
		await expect(reader.read()).rejects.toThrow();
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain("failed after the first chunk");
	});

	test("one whose body the handler has read is a bare 500, and reported", async () => {
		errors.length = 0;
		const response = await fetch(origin + "/read-already");

		expect(response.status).toBe(500);
		expect(errors).toHaveLength(1);
	});

	test("a HEAD gets no body, and the stream is told", async () => {
		cancelled = undefined;
		const response = await fetch(origin + "/chunks", { method: "HEAD" });

		expect(response.status).toBe(200);
		expect(await response.text()).toBe("");
		expect(cancelled).toBeDefined();
	});

	test("a client that leaves in the middle of a stream has the stream told", async () => {
		errors.length = 0;
		cancelled = undefined;
		let open = () => {};
		go = new Promise((resolve) => (open = resolve));

		const socket = connect(port, "127.0.0.1");
		socket.on("error", () => {});
		const firstChunk = new Promise<void>((resolve) => {
			socket.on("data", (chunk) => {
				if (chunk.toString().includes("one ")) resolve();
			});
		});
		socket.write("GET /chunks HTTP/1.1\r\nHost: example.com\r\n\r\n");
		await firstChunk;
		socket.destroy();
		await gone();

		expect(cancelled).toBeDefined();
		open();
		await sleep(10);
		expect(errors).toEqual([]);
	});

	test("a stream that fails when it is told is reported", async () => {
		errors.length = 0;
		let open = () => {};
		go = new Promise((resolve) => (open = resolve));

		const socket = connect(port, "127.0.0.1");
		socket.on("error", () => {});
		const firstChunk = new Promise<void>((resolve) => {
			socket.on("data", (chunk) => {
				if (chunk.toString().includes("one ")) resolve();
			});
		});
		socket.write("GET /cancel-fails HTTP/1.1\r\nHost: example.com\r\n\r\n");
		await firstChunk;
		socket.destroy();
		await gone();
		open();

		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain("failed when it was told");
	});
});

test("a response of Bartok that is returned for a second request is a bare 500, and reported", async () => {
	const errors: unknown[] = [];
	const shared = text("Hello");
	const inner = chain().createHandler(() => shared);
	const server = createServer(
		createNodeListener(
			// Through a handler that calls another: a response may go through
			// more than one of them on its way out.
			chain().createHandler((ctx) => inner(ctx)),
			{ onUnhandledError: (error) => errors.push(error) },
		),
	);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

		const first = await fetch(origin);
		expect(first.status).toBe(200);
		expect(await first.text()).toBe("Hello");
		expect(errors).toEqual([]);

		const second = await fetch(origin);
		expect(second.status).toBe(500);
		expect(await second.text()).toBe("");
		expect(errors.map(String)).toEqual([
			"TypeError: The response was already sent. A response can only be sent once: create a new one for each request.",
		]);
	} finally {
		server.close();
	}
});

describe("an error goes to one `onUnhandledError`", () => {
	// "/throws" goes wrong in the run, "/bad-header" where the response is
	// written, and "/stream" while its body is sent.
	async function reported(
		path: string,
		given: { handler: boolean; adapter: boolean },
	): Promise<string[]> {
		const reports: string[] = [];
		const to =
			(name: string) =>
			(error: unknown, ctx: { request: { path: string } }): void => {
				reports.push(
					`${name} ${ctx.request.path}: ${(error as Error).message}`,
				);
			};
		const inner = chain().createHandler(
			({ request }) => {
				if (request.path === "/throws") throw new Error("thrown");
				if (request.path === "/stream") {
					return failing(
						(async function* () {
							yield new TextEncoder().encode("one");
							await new Promise((resolve) => setTimeout(resolve, 10));
							throw new Error("the body failed");
						})(),
					);
				}
				const response = text("never sent");
				response.headers.set("x-bad", "line\nbreak");
				return response;
			},
			given.handler ? { onUnhandledError: to("handler") } : {},
		);
		const server = createServer(
			createNodeListener(
				inner,
				given.adapter ? { onUnhandledError: to("adapter") } : {},
			),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		let outcome: string;
		try {
			const port = (server.address() as AddressInfo).port;
			outcome = await fetch(`http://127.0.0.1:${port}${path}`)
				.then(
					async (response) =>
						`was answered with ${response.status} and ${JSON.stringify(await response.text())}`,
				)
				.catch(
					(error: unknown) =>
						`failed with ${String(error)} (${String((error as Error).cause)})`,
				);
		} finally {
			server.close();
		}
		// Every case here has something to report. Once in many runs of the
		// whole suite there was nothing: this says what the client saw then.
		if (reports.length === 0) {
			throw new Error(
				`Nothing was reported for ${path}: the request ${outcome}`,
			);
		}
		return reports;
	}

	test("the handler's alone hears of everything", async () => {
		const given = { handler: true, adapter: false };
		expect(await reported("/throws", given)).toEqual([
			"handler /throws: thrown",
		]);
		expect((await reported("/bad-header", given))[0]).toMatch(
			/^handler \/bad-header: /,
		);
		expect(await reported("/stream", given)).toEqual([
			"handler /stream: the body failed",
		]);
	});

	test("the adapter's alone hears of everything", async () => {
		const given = { handler: false, adapter: true };
		expect(await reported("/throws", given)).toEqual([
			"adapter /throws: thrown",
		]);
		expect((await reported("/bad-header", given))[0]).toMatch(
			/^adapter \/bad-header: /,
		);
		expect(await reported("/stream", given)).toEqual([
			"adapter /stream: the body failed",
		]);
	});

	test("with both, each hears of its own", async () => {
		const given = { handler: true, adapter: true };
		expect(await reported("/throws", given)).toEqual([
			"handler /throws: thrown",
		]);
		expect((await reported("/bad-header", given))[0]).toMatch(
			/^adapter \/bad-header: /,
		);
		expect(await reported("/stream", given)).toEqual([
			"adapter /stream: the body failed",
		]);
	});
});

// A web stream is written as it is read, with no stream of Node between
// the two: what that has to do by itself.
describe("a web stream as the body", () => {
	const sleep = (ms: number) =>
		new Promise((resolve) => setTimeout(resolve, ms));

	const CHUNK = new Uint8Array(64 * 1024).fill(97);
	const CHUNKS = 2000;

	// How often the source of "/…/large" was asked.
	let asked = 0;
	const large = () => {
		asked = 0;
		return new ReadableStream<Uint8Array>({
			pull(controller) {
				if (asked++ < CHUNKS) controller.enqueue(CHUNK);
				else controller.close();
			},
		});
	};

	// A stream of what is given, which fails where an `Error` stands.
	const streamOf = (...parts: unknown[]) => {
		let index = 0;
		return new ReadableStream<Uint8Array>({
			async pull(controller) {
				// The first is sent before the next is made.
				if (index > 0) await sleep(20);
				const part = parts[index++];
				if (part instanceof Error) controller.error(part);
				else if (part === undefined) controller.close();
				else controller.enqueue(part as Uint8Array);
			},
		});
	};

	const one = new TextEncoder().encode("one ");
	const bodies: Record<string, () => ReadableStream<Uint8Array>> = {
		large,
		"fails-at-once": () => streamOf(new Error("failed at once")),
		"fails-later": () => streamOf(one, new Error("failed later")),
		"no-bytes-at-once": () => streamOf({ not: "bytes" }),
		"no-bytes-later": () => streamOf(one, { not: "bytes" }),
		strings: () => streamOf(one, "two ", "three"),
	};

	const errors: unknown[] = [];
	let server: Server;
	let port: number;

	beforeAll(async () => {
		const answering = chain().createHandler(({ request }) => {
			const [, kind, name] = request.path.split("/");
			const body = bodies[name!]!();
			if (kind === "fetch") {
				return new Response(body, { status: 201, headers: { "x-ok": "1" } });
			}

			const response = new BartokResponse(body, { status: 201 });
			response.headers.set("x-ok", "1");
			return response;
		});

		server = createServer(
			createNodeListener(answering, {
				onUnhandledError: (error) => errors.push(error),
			}),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		port = (server.address() as AddressInfo).port;
	});

	afterAll(() => {
		server.close();
	});

	// What a client is sent until the connection ends, and whether it ended
	// in order.
	const exchange = (path: string) =>
		new Promise<{ text: string; whole: boolean }>((resolve) => {
			const socket = connect(port, "127.0.0.1");
			let text = "";
			let whole = true;
			socket.on("error", () => (whole = false));
			socket.on("data", (chunk: Buffer) => (text += chunk.toString("latin1")));
			socket.on("close", () => resolve({ text, whole }));
			socket.write(
				`GET ${path} HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n`,
			);
		});

	describe.each([
		["of a response of Bartok's own", "own"],
		["of a Fetch Response", "fetch"],
	])("%s", (_name, kind) => {
		test("is not read ahead of a client that does not read, and is sent whole to one that does", async () => {
			const socket = connect(port, "127.0.0.1");
			socket.on("error", () => {});
			// Nothing reads the socket yet.
			socket.pause();
			socket.write(
				`GET /${kind}/large HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n`,
			);

			await sleep(300);
			// What the buffers between the two hold, and not all of it.
			expect(asked).toBeGreaterThan(0);
			expect(asked).toBeLessThan(CHUNKS / 2);

			let received = 0;
			const ended = new Promise<void>((resolve) => socket.on("close", resolve));
			socket.on("data", (chunk: Buffer) => (received += chunk.byteLength));
			socket.resume();
			await ended;

			expect(asked).toBe(CHUNKS + 1);
			expect(received).toBeGreaterThan(CHUNKS * CHUNK.byteLength);
		}, 20_000);

		test("one that fails before its first chunk is a bare 500, and reported", async () => {
			errors.length = 0;
			const { text } = await exchange(`/${kind}/fails-at-once`);

			expect(text).toMatch(/^HTTP\/1\.1 500 /);
			expect(text).not.toContain("x-ok");
			expect(errors.map(String)).toEqual(["Error: failed at once"]);
		});

		test("one that fails later takes the connection with it, and is reported", async () => {
			errors.length = 0;
			const { text } = await exchange(`/${kind}/fails-later`);

			expect(text).toMatch(/^HTTP\/1\.1 201 /);
			expect(text).toContain("one ");
			// No last chunk: the client knows that this is not all of it.
			expect(text.endsWith("0\r\n\r\n")).toBe(false);
			expect(errors.map(String)).toEqual(["Error: failed later"]);
		});

		test("one that gives what is no bytes fails as one that throws", async () => {
			errors.length = 0;
			const atOnce = await exchange(`/${kind}/no-bytes-at-once`);
			expect(atOnce.text).toMatch(/^HTTP\/1\.1 500 /);
			expect(errors).toHaveLength(1);
			expect((errors[0] as NodeJS.ErrnoException).code).toBe(
				"ERR_INVALID_ARG_TYPE",
			);

			errors.length = 0;
			const later = await exchange(`/${kind}/no-bytes-later`);
			expect(later.text).toMatch(/^HTTP\/1\.1 201 /);
			expect(later.text.endsWith("0\r\n\r\n")).toBe(false);
			expect(errors).toHaveLength(1);
		});

		test("strings among its chunks are sent as they are", async () => {
			const response = await fetch(`http://127.0.0.1:${port}/${kind}/strings`);
			expect(await response.text()).toBe("one two three");
		});
	});
});
