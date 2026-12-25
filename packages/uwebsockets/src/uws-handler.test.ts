import { connect } from "node:net";
import {
	bartok,
	BartokResponse,
	empty,
	json,
	text,
	type BaseContext,
} from "bartokjs";
import uWS from "uWebSockets.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
	createUWebSocketsHandler,
	type UWebSocketsHandlerOptions,
} from "./uws-handler.ts";

// The adapter is tested as the other adapters are in suite.test.ts. Here
// is what it does differently, and what only it does.

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

interface Served {
	port: number;
	origin: string;
	close(): void;
}

function serve(
	handler: Parameters<typeof createUWebSocketsHandler>[0],
	options?: UWebSocketsHandlerOptions,
): Promise<Served> {
	return new Promise((resolve, reject) => {
		const server = uWS.App();
		server
			.any("/*", createUWebSocketsHandler(handler, options))
			.listen(0, (socket) => {
				if (!socket) {
					reject(new Error("Could not listen"));
					return;
				}

				const port = uWS.us_socket_local_port(socket);
				resolve({
					port,
					origin: `http://127.0.0.1:${port}`,
					close: () => server.close(),
				});
			});
	});
}

// Raw bytes on a connection of its own, and everything that came back. The
// connection is closed after `closeAfter`, when the server does not.
function raw(port: number, request: string, closeAfter = 150): Promise<string> {
	return new Promise((resolve) => {
		const socket = connect(port, "127.0.0.1");
		let answer = "";
		socket.on("data", (chunk) => (answer += chunk.toString("latin1")));
		socket.on("close", () => resolve(answer));
		socket.on("error", () => resolve(answer));
		// The time counts from when the request has gone out.
		socket.write(Buffer.from(request, "latin1"), () => {
			setTimeout(() => socket.destroy(), closeAfter);
		});
	});
}

const headOf = (answer: string) => answer.slice(0, answer.indexOf("\r\n\r\n"));
const count = (text: string, part: RegExp) => text.match(part)?.length ?? 0;

// 24 MiB that say where they are, in pieces of 64 KiB. `waited` is told
// when whoever read made the body wait.
const BIG = 24 * 1024 * 1024;
async function* big(waited: () => void): AsyncGenerator<Uint8Array> {
	for (let sent = 0; sent < BIG;) {
		const chunk = new Uint8Array(Math.min(64 * 1024, BIG - sent));
		for (let i = 0; i < chunk.length; i++) chunk[i] = (sent + i) % 251;
		sent += chunk.length;
		const before = performance.now();
		yield chunk;
		if (performance.now() - before > 50) waited();
	}
}

function isBig(bytes: Uint8Array): boolean {
	if (bytes.length !== BIG) return false;
	for (let i = 0; i < bytes.length; i++) {
		if (bytes[i] !== i % 251) return false;
	}
	return true;
}

describe("createUWebSocketsHandler()", () => {
	const log: string[] = [];
	const reported: string[] = [];
	const waiting: Promise<unknown>[] = [];
	const closing = new AbortController();
	const once = text("for one request");

	const app = bartok()
		.get("/request", ({ request }) =>
			json({
				scheme: request.scheme,
				url: request.toURL()?.href,
				closing: request.closingSignal === closing.signal,
			}),
		)
		.get("/hello", () => text("Hello"))
		.get("/empty", () => empty())
		.get("/created", () => json({ made: true }, { status: 201 }))
		.get(
			"/reason",
			() => new BartokResponse("x", { status: 299, statusText: "Just So" }),
		)
		.get(
			"/bad-reason",
			() => new BartokResponse("x", { status: 200, statusText: "a\r\nb: c" }),
		)
		.get("/bad-status", () => new BartokResponse("x", { status: 99 }))
		.get("/bad-name", () => {
			const response = text("never sent");
			response.headers.set("x-ok", "1");
			// Past what the headers of Bartok check themselves.
			(response.headers as unknown as { flat: string[] }).flat.push(
				"x bad",
				"1",
			);
			return response;
		})
		.get("/not-modified", () => {
			const response = new BartokResponse(null, { status: 304 });
			response.headers.set("content-length", "26");
			return response;
		})
		.get("/says-its-length", () => {
			const response = text("12345");
			response.headers.set("content-length", "5");
			return response;
		})
		.get("/once", () => once)
		.get("/fetch", () => new Response("from fetch"))
		.get(
			"/web-stream-fails",
			() =>
				new BartokResponse(
					new ReadableStream<Uint8Array>({
						async start(controller) {
							controller.enqueue(encode("one "));
							await sleep(20);
							controller.error(new Error("the web stream failed"));
						},
					}) as unknown as AsyncIterable<Uint8Array>,
				),
		)
		.get(
			"/fetch-stream",
			() =>
				new Response(
					new ReadableStream<Uint8Array>({
						async start(controller) {
							controller.enqueue(encode("one "));
							await sleep(20);
							controller.enqueue(encode("two"));
							controller.close();
						},
					}),
				),
		)
		.get("/big", () => new BartokResponse(big(() => log.push("big waited"))))
		.get("/big-with-length", () => {
			const response = new BartokResponse(big(() => log.push("big waited")));
			response.headers.set("content-length", String(BIG));
			return response;
		})
		.get("/declared/{said}/{sent}", ({ params }) => {
			const sent = Number(params.sent);
			const response = new BartokResponse(
				(async function* () {
					try {
						for (let i = 0; i < sent; i += 4) {
							yield encode("abcd");
							await sleep(5);
						}
					} finally {
						log.push("declared: ended");
					}
				})(),
			);
			response.headers.set("content-length", params.said);
			return response;
		})
		.post("/at-once", () => text("not read"))
		.post("/late", async ({ request }) => {
			await sleep(20);
			return text(await request.text(0));
		})
		.post("/too-late", ({ request }) => {
			setTimeout(() => {
				Promise.resolve()
					.then(() => request.text(0))
					.catch((error: unknown) => log.push(`too late: ${String(error)}`));
			}, 20);
			return text("sent");
		})
		.post("/slow-reader", async ({ request }) => {
			let length = 0;
			let good = true;
			for await (const chunk of request.stream) {
				for (let i = 0; i < chunk.length; i++) {
					if (chunk[i] !== (length + i) % 251) good = false;
				}
				length += chunk.length;
				await sleep(2);
			}
			return json({ length, good });
		})
		.post("/upload", async ({ request }) => {
			try {
				const body = await request.bytes(0);
				return json({ length: body.length });
			} catch (error) {
				log.push(`upload: ${String(error)}, aborted = ${request.aborted}`);
				return text("gone");
			}
		})
		.get("/address", ({ request }) => {
			if (request.queryString === "?read") void request.remoteAddress;
			setTimeout(() => log.push(`address: ${request.remoteAddress}`), 20);
			return text("sent");
		})
		.get("/headers", ({ request }) =>
			json({
				accept: request.headers.get("Accept"),
				cookie: request.headers.get("cookie"),
				names: [...request.headers.keys()],
			}),
		)
		.post("/wait-until", ({ request }) => {
			request.waitUntil(sleep(1));
			return empty();
		})
		.get("/throw", () => {
			throw new Error("thrown by a route");
		})
		.get("/bad-header", () => {
			const response = text("never sent");
			response.headers.set("x-bad", "line\nbreak");
			return response;
		});

	let server: Served;
	let secure: Served;

	beforeAll(async () => {
		server = await serve(app.createHandler(), {
			onUnhandledError: (error) => reported.push(String(error)),
			waitUntil: (promise) => waiting.push(promise),
			closingSignal: closing.signal,
		});
		secure = await serve(app.createHandler(), { scheme: "https" });
	});

	afterAll(() => {
		server.close();
		secure.close();
	});

	const get = (path: string, headers = "") =>
		raw(
			server.port,
			`GET ${path} HTTP/1.1\r\nHost: example.com\r\n${headers}Connection: close\r\n\r\n`,
		);

	describe("the request", () => {
		test("has the scheme that the handler was told, and is of http without", async () => {
			const plain = await fetch(`${server.origin}/request`);
			expect(await plain.json()).toEqual({
				scheme: "http",
				url: `${server.origin}/request`,
				closing: true,
			});

			const told = await fetch(`${secure.origin}/request`);
			expect(await told.json()).toEqual({
				scheme: "https",
				url: `https://127.0.0.1:${secure.port}/request`,
				closing: false,
			});
		});

		test("a header that came twice is one value, and cookies are joined as cookies", async () => {
			const answer = await get(
				"/headers",
				"Accept: text/html\r\nCookie: a=1\r\naccept: text/plain\r\nCookie: b=2\r\n",
			);

			expect(JSON.parse(answer.slice(answer.indexOf("{")))).toEqual({
				accept: "text/html, text/plain",
				cookie: "a=1; b=2",
				names: ["host", "accept", "cookie", "connection"],
			});
		});

		test("the address is not to be had once the response was sent, unless it was read before", async () => {
			log.length = 0;
			await get("/address");
			await get("/address?read");
			await sleep(40);

			expect(log).toEqual(["address: null", "address: 127.0.0.1"]);
		});

		test("waitUntil() gives its promise to the option", async () => {
			waiting.length = 0;
			await fetch(`${server.origin}/wait-until`, { method: "POST" });

			expect(waiting).toHaveLength(1);
			await expect(waiting[0]).resolves.toBeUndefined();
		});
	});

	describe("the head of a response", () => {
		test("a 200 has one length and a type", async () => {
			const head = headOf(await get("/hello"));

			expect(head).toMatch(/^HTTP\/1\.1 200 OK\r\n/);
			expect(count(head, /content-length: 5\r?$/gim)).toBe(1);
			expect(count(head, /content-length/gi)).toBe(1);
			expect(head).toMatch(/content-type: text\/plain/i);
		});

		test("a length that the response says itself is not written twice", async () => {
			const head = headOf(await get("/says-its-length"));

			expect(count(head, /content-length/gi)).toBe(1);
		});

		test("a status has its reason, and the one that the response gives", async () => {
			expect(await get("/created")).toMatch(/^HTTP\/1\.1 201 Created\r\n/);
			expect(await get("/reason")).toMatch(/^HTTP\/1\.1 299 Just So\r\n/);
		});

		test("a response without a body has a length of zero, and a 304 the one that it says", async () => {
			expect(headOf(await get("/empty"))).toMatch(/^HTTP\/1\.1 204 /);
			expect(count(headOf(await get("/empty")), /content-length/gi)).toBe(0);

			const head = headOf(await get("/not-modified"));
			expect(head).toMatch(/^HTTP\/1\.1 304 /);
			expect(head).toMatch(/content-length: 26/i);
		});

		test("a HEAD has the length of the GET and no body", async () => {
			const answer = await raw(
				server.port,
				"HEAD /hello HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
			);

			expect(count(answer, /content-length: 5/gi)).toBe(1);
			expect(answer.endsWith("\r\n\r\n")).toBe(true);
		});

		test.each([
			["a reason with a line break", "/bad-reason"],
			["a status that is none", "/bad-status"],
			["a name with a space", "/bad-name"],
			["a value with a line break", "/bad-header"],
		])("%s is a bare 500, and is reported", async (_name, path) => {
			reported.length = 0;
			const answer = await get(path);

			expect(answer).toMatch(/^HTTP\/1\.1 500 Internal Server Error\r\n/);
			expect(answer).not.toContain("x-ok");
			expect(answer).not.toContain("never sent");
			expect(reported).toHaveLength(1);
		});

		test("a response that is returned for a second request is refused", async () => {
			reported.length = 0;
			const first = await fetch(`${server.origin}/once`);
			const second = await fetch(`${server.origin}/once`);

			expect(await first.text()).toBe("for one request");
			expect(second.status).toBe(500);
			expect(reported).toEqual([
				"TypeError: The response was already sent. A response can only be sent once: create a new one for each request.",
			]);
		});
	});

	describe("a body that is sent over time", () => {
		test("a Fetch response that was made of a string is sent whole, with its length", async () => {
			const answer = await get("/fetch");

			expect(count(headOf(answer), /content-length: 10/gi)).toBe(1);
			expect(answer).not.toMatch(/transfer-encoding/i);
			expect(answer.endsWith("\r\n\r\nfrom fetch")).toBe(true);
		});

		test("a Fetch response with a stream is sent in chunks", async () => {
			const response = await fetch(`${server.origin}/fetch-stream`);

			expect(response.headers.get("transfer-encoding")).toBe("chunked");
			expect(await response.text()).toBe("one two");
		});

		test.each([
			["in chunks", "/big", null],
			["with its length", "/big-with-length", String(BIG)],
		])(
			"waits for a client that is slow (%s)",
			async (_name, path, length) => {
				log.length = 0;
				const response = await fetch(`${server.origin}${path}`);
				// The client does not read: what the system keeps for it
				// fills, and the body has to wait.
				await sleep(300);
				const bytes = new Uint8Array(await response.arrayBuffer());

				expect(response.headers.get("content-length")).toBe(length);
				expect(isBig(bytes)).toBe(true);
				expect(log).toContain("big waited");
			},
			20_000,
		);

		test("a web stream that fails after its first chunk is reported once", async () => {
			reported.length = 0;
			const result = await fetch(`${server.origin}/web-stream-fails`)
				.then((response) => response.text())
				.catch((error: unknown) => error);
			await sleep(20);

			expect(result).toBeInstanceOf(Error);
			expect(reported).toEqual(["Error: the web stream failed"]);
		});

		test("with a length is sent with that length", async () => {
			log.length = 0;
			const answer = await get("/declared/8/8");

			expect(count(headOf(answer), /content-length: 8/gi)).toBe(1);
			expect(answer).not.toMatch(/transfer-encoding/i);
			expect(answer.endsWith("\r\n\r\nabcdabcd")).toBe(true);
		});

		test("that has more than its length is cut there, and is told to stop", async () => {
			log.length = 0;
			reported.length = 0;
			const answer = await get("/declared/6/400");
			await sleep(20);

			expect(answer.endsWith("\r\n\r\nabcdab")).toBe(true);
			expect(log).toEqual(["declared: ended"]);
		});

		test("that has less than its length breaks the connection, and is reported", async () => {
			reported.length = 0;
			const result = await fetch(`${server.origin}/declared/12/8`)
				.then((response) => response.text())
				.catch((error: unknown) => error);

			expect(result).toBeInstanceOf(Error);
			expect(reported).toEqual([
				"Error: The response body ended after 8 bytes, and its content-length is 12",
			]);
		});

		test("that has nothing where it says a length is a bare 500", async () => {
			reported.length = 0;
			const answer = await get("/declared/12/0");

			expect(answer).toMatch(/^HTTP\/1\.1 500 /);
			expect(reported).toEqual([
				"Error: The response body ended after 0 bytes, and its content-length is 12",
			]);
		});
	});

	describe("the body of a request", () => {
		const post = (path: string, body: string | Uint8Array<ArrayBuffer>) =>
			fetch(`${server.origin}${path}`, { method: "POST", body });

		test("is kept for a handler that reads it after it has waited", async () => {
			const response = await post("/late", "kept until it was read");

			expect(await response.text()).toBe("kept until it was read");
		});

		test("that nobody reads does not stand in the way of the next request", async () => {
			const answer = await raw(
				server.port,
				"POST /at-once HTTP/1.1\r\nHost: example.com\r\nContent-Length: 5\r\n\r\nabcde" +
					"GET /hello HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
			);

			expect(count(answer, /HTTP\/1\.1 200 OK\r\n/g)).toBe(2);
			expect(answer.endsWith("Hello")).toBe(true);
		});

		test("cannot be read once the response was sent", async () => {
			log.length = 0;
			await post("/too-late", "x".repeat(10));
			await sleep(50);

			expect(log).toEqual([
				"too late: TypeError: The request body cannot be read after its response was sent",
			]);
		});

		test("makes a client wait for a reader that is slow, and comes whole", async () => {
			const bytes = new Uint8Array(2 * 1024 * 1024);
			for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
			const response = await post("/slow-reader", bytes);

			expect(await response.json()).toEqual({
				length: bytes.length,
				good: true,
			});
		}, 20_000);

		test("in several pieces with a length comes whole", async () => {
			const bytes = new Uint8Array(3 * 1024 * 1024);
			const response = await post("/upload", bytes);

			expect(await response.json()).toEqual({ length: bytes.length });
		});

		test("fails for a client that goes away before all of it has come", async () => {
			log.length = 0;
			await raw(
				server.port,
				"POST /upload HTTP/1.1\r\nHost: example.com\r\nContent-Length: 100\r\n\r\nabc",
				30,
			);
			// Until the handler has said so, and not after some time.
			for (let n = 0; n < 400 && log.length === 0; n++) await sleep(5);

			expect(log).toEqual([
				"upload: RequestAbortedError: The client disconnected before the request body was read, aborted = true",
			]);
		});
	});
});

describe("where an error goes", () => {
	const routes = bartok()
		.get("/throw", () => {
			throw new Error("thrown by a route");
		})
		.get("/bad-header", () => {
			const response = text("never sent");
			response.headers.set("x-bad", "line\nbreak");
			return response;
		});

	async function heard(
		ofHandler: boolean,
		ofAdapter: boolean,
	): Promise<{ handler: string[]; adapter: string[] }> {
		const handler: string[] = [];
		const adapter: string[] = [];
		const say =
			(list: string[]) =>
			(error: unknown, ctx: BaseContext): void => {
				list.push(`${(error as Error).message} (${ctx.request.path})`);
			};

		const server = await serve(
			routes.createHandler(ofHandler ? { onUnhandledError: say(handler) } : {}),
			ofAdapter ? { onUnhandledError: say(adapter) } : {},
		);
		try {
			await fetch(`${server.origin}/throw`);
			await fetch(`${server.origin}/bad-header`);
		} finally {
			server.close();
		}

		return { handler, adapter };
	}

	const thrown = "thrown by a route (/throw)";
	const refused = expect.stringMatching(
		/^Invalid character in .* \(\/bad-header\)$/,
	);

	test("with both, each hears of its own", async () => {
		expect(await heard(true, true)).toEqual({
			handler: [thrown],
			adapter: [refused],
		});
	});

	test("with the handler's alone, it hears of both", async () => {
		expect(await heard(true, false)).toEqual({
			handler: [thrown, refused],
			adapter: [],
		});
	});

	test("with the adapter's alone, it hears of both", async () => {
		expect(await heard(false, true)).toEqual({
			handler: [],
			adapter: [thrown, refused],
		});
	});
});

describe("behind a proxy", () => {
	const app = bartok().get("/request", ({ request }) =>
		json({
			scheme: request.scheme,
			rawHost: request.rawHost,
			remoteAddress: request.remoteAddress,
			url: request.toURL()?.href ?? null,
			webUrl: request.toWebRequest().url,
		}),
	);

	const headers = {
		"x-forwarded-for": "1.1.1.1, 203.0.113.7",
		"x-forwarded-proto": "https",
		"x-forwarded-host": "example.com",
	};

	const ask = async (options: UWebSocketsHandlerOptions) => {
		const served = await serve(app.createHandler(), options);
		try {
			const response = await fetch(served.origin + "/request", { headers });
			return (await response.json()) as Record<string, string | null>;
		} finally {
			served.close();
		}
	};

	test("nothing is believed until it is asked for", async () => {
		expect(await ask({})).toMatchObject({
			scheme: "http",
			remoteAddress: "127.0.0.1",
		});
	});

	test("a proxy is believed for the address and the scheme, and for the host when it is asked for", async () => {
		expect(await ask({ proxy: 1 })).toMatchObject({
			scheme: "https",
			remoteAddress: "203.0.113.7",
		});

		expect(
			await ask({ proxy: { trust: ["127.0.0.1"], host: "x-forwarded-host" } }),
		).toMatchObject({
			remoteAddress: "203.0.113.7",
			url: "https://example.com/request",
			webUrl: "https://example.com/request",
		});
	});

	test("an origin is the scheme and the host of every request", async () => {
		expect(await ask({ origin: "https://example.com" })).toMatchObject({
			url: "https://example.com/request",
			webUrl: "https://example.com/request",
			remoteAddress: "127.0.0.1",
		});
	});
});
