// A middleware of Node that wraps the response, in front of Bartok:
// `compression`. First in a Connect app, where nothing of Bartok knows of
// it, which says what holds and what does not. Then as the middleware of
// `serve()`, where the adapter flushes what comes in pieces.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http, {
	createServer,
	type IncomingHttpHeaders,
	type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGunzip } from "node:zlib";
import compression from "compression";
import connect, { type NextHandleFunction } from "connect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { bartok, BartokResponse, json, text } from "@bartokjs/bartok";
import {
	createNodeMiddleware,
	serve,
	type Server as BartokServer,
} from "@bartokjs/bartok/node";
import { serverSentEvents } from "@bartokjs/bartok/sse";
import { file } from "@bartokjs/bartok/static";

// See express.test.ts.
const onNode = !("bun" in process.versions) && !("deno" in process.versions);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const encode = (value: string) => new TextEncoder().encode(value);

const LARGE = "0123456789".repeat(10_000);
const LINES = Array.from(
	{ length: 400 },
	(_, i) => `line ${String(i)} of a file that is worth compressing\n`,
).join("");
const PIECE = new Uint8Array(64 * 1024).map((_, i) => i % 251);

const dir = mkdtempSync(join(tmpdir(), "bartok-compression-"));
const LONG = join(dir, "long.txt");
writeFileSync(LONG, LINES);

// What lets a body go on, for the routes that wait in their middle.
let release: (() => void) | undefined;
const gate = () => new Promise<void>((resolve) => (release = resolve));

const left = { aborted: false, ended: false };
const reported: unknown[] = [];

const app = bartok()
	.get("/small", () => text("hi"))
	.get("/large", () => text(LARGE))
	.get("/json", () =>
		json({ rows: Array.from({ length: 2000 }, (_, id) => ({ id })) }),
	)
	.get("/file", ({ request }) => file(request, LONG))
	.get(
		"/own-encoding",
		() =>
			new BartokResponse(encode("encoded by the app ".repeat(100)), {
				headers: { "content-type": "text/plain", "content-encoding": "br" },
			}),
	)
	.get(
		"/stream",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("first ".repeat(300));
					await gate();
					yield encode("last ".repeat(300));
				})(),
				{ headers: { "content-type": "text/plain" } },
			),
	)
	.get("/events", ({ request }) => {
		const response = serverSentEvents(request, async function* () {
			yield { data: "first" };
			await gate();
			yield { data: "last" };
		});
		// As events were before they said `no-transform` by themselves.
		if (request.queryString === "?transformed") {
			response.headers.set("cache-control", "no-cache");
		}
		return response;
	})
	.get(
		"/broken",
		() =>
			new BartokResponse(
				(async function* () {
					yield encode("the first piece ".repeat(200));
					await sleep(50);
					throw new Error("on purpose");
				})(),
				{ headers: { "content-type": "text/plain" } },
			),
	)
	.get(
		"/big",
		() =>
			new BartokResponse(
				(async function* () {
					await Promise.resolve();
					for (let i = 0; i < 320; i++) yield PIECE;
				})(),
				{ headers: { "content-type": "text/plain" } },
			),
	)
	.get("/forever", ({ request }) => {
		left.aborted = left.ended = false;
		request.abortSignal?.addEventListener("abort", () => {
			left.aborted = true;
		});

		return new BartokResponse(
			(async function* () {
				try {
					for (;;) {
						yield encode("more ".repeat(400));
						await sleep(20);
					}
				} finally {
					left.ended = true;
				}
			})(),
			{ headers: { "content-type": "text/plain" } },
		);
	});

const middleware = createNodeMiddleware(
	app.createHandler({ onUnhandledError: (error) => void reported.push(error) }),
);

const servers: Server[] = [];
let served: BartokServer | undefined;

async function listen(...before: NextHandleFunction[]): Promise<number> {
	const stack = connect();
	for (const one of before) stack.use(one);
	stack.use(middleware);

	const server = createServer(stack);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return (server.address() as AddressInfo).port;
}

let alone: number;
let compressed: number;
// By `serve()`, with the middleware as its own.
let own: number;

beforeAll(async () => {
	if (!onNode) return;
	alone = await listen();
	// Its types are those of Express, whose requests are Node's with more.
	const gzip = () => compression() as unknown as NextHandleFunction;
	compressed = await listen(gzip());

	// Given as it comes: the types of a list take a middleware of Express.
	served = serve(
		app,
		{
			hostname: "127.0.0.1",
			port: 0,
			silent: true,
			gracefulShutdown: false,
			onUnhandledError: (error) => void reported.push(error),
		},
		{ middleware: [compression()] },
	);
	await served.ready;
	own = served.address!.port;
});

afterAll(async () => {
	await served?.close({ force: true });
	for (const server of servers) {
		server.close();
		server.closeAllConnections();
	}
	rmSync(dir, { recursive: true, force: true });
});

interface Answer {
	status: number;
	headers: IncomingHttpHeaders;
	/** How many bytes came, as they were sent. */
	sent: number;
	/** The body, decoded when it was encoded with gzip. */
	body(): Buffer;
	/** Resolves when the response is over: whether it ended as a whole. */
	over: Promise<boolean>;
	leave(): void;
}

// With a client that decodes nothing by itself, so that what was sent is
// what is seen.
function ask(
	port: number,
	path: string,
	init: { method?: string; headers?: Record<string, string> } = {},
): Promise<Answer> {
	return new Promise((resolve, reject) => {
		const request = http.request(
			{
				host: "127.0.0.1",
				port,
				path,
				method: init.method ?? "GET",
				agent: false,
				headers: { "accept-encoding": "gzip", ...init.headers },
			},
			(response) => {
				const decoded: Buffer[] = [];
				let sent = 0;
				response.on("data", (chunk: Buffer) => (sent += chunk.byteLength));

				const gzip = response.headers["content-encoding"] === "gzip";
				const readable = gzip ? response.pipe(createGunzip()) : response;
				readable.on("data", (chunk: Buffer) => decoded.push(chunk));
				// A body that is cut off is no gzip.
				readable.on("error", () => {});

				resolve({
					status: response.statusCode!,
					headers: response.headers,
					get sent() {
						return sent;
					},
					body: () => Buffer.concat(decoded),
					over: new Promise((over) => {
						// Whole when all of it was decoded, and not before.
						readable.on("end", () => over(true));
						readable.on("error", () => over(false));
						response.on("close", () => {
							if (!response.complete) over(false);
						});
					}),
					leave: () => request.destroy(),
				});
			},
		);
		request.on("error", reject);
		request.end();
	});
}

async function whole(...args: Parameters<typeof ask>): Promise<Answer> {
	const answer = await ask(...args);
	expect(await answer.over).toBe(true);
	return answer;
}

async function until(what: string, check: () => boolean): Promise<void> {
	for (let tries = 0; tries < 100; tries++) {
		if (check()) return;
		await sleep(20);
	}
	throw new Error(`Timed out: ${what}`);
}

describe.runIf(onNode)("compression() in front of Bartok: what holds", () => {
	test("a large body is compressed, and is the same when decoded", async () => {
		const large = await whole(compressed, "/large");
		expect(large.headers["content-encoding"]).toBe("gzip");
		expect(large.headers.vary).toBe("Accept-Encoding");
		expect(large.sent).toBeLessThan(1000);
		expect(large.body().toString()).toBe(LARGE);

		const rows = await whole(compressed, "/json");
		expect(rows.headers["content-encoding"]).toBe("gzip");
		expect(rows.headers["content-type"]).toBe("application/json");
		expect(
			(JSON.parse(rows.body().toString()) as { rows: unknown[] }).rows,
		).toHaveLength(2000);
	});

	test("a small body, and one for a client that takes no gzip, are sent as they are", async () => {
		const small = await whole(compressed, "/small");
		expect(small.headers["content-encoding"]).toBeUndefined();
		expect(small.body().toString()).toBe("hi");

		const plain = await whole(compressed, "/large", {
			headers: { "accept-encoding": "identity" },
		});
		expect(plain.headers["content-encoding"]).toBeUndefined();
		expect(plain.body().toString()).toBe(LARGE);

		// Their length is not said any more. Bartok leaves it to Node for a
		// body that it has whole, and the middleware sends the headers
		// before Node has seen the body.
		expect((await whole(alone, "/small")).headers["content-length"]).toBe("2");
		expect(small.headers["content-length"]).toBeUndefined();
		expect(plain.headers["content-length"]).toBeUndefined();
	});

	test("a HEAD has the headers of what is not compressed, and no body", async () => {
		const head = await whole(compressed, "/large", { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(head.headers["content-length"]).toBe(String(LARGE.length));
		expect(head.headers["content-encoding"]).toBeUndefined();
		expect(head.sent).toBe(0);
	});

	test("a file is compressed, and a copy that is still good gets its 304", async () => {
		const sent = await whole(compressed, "/file");
		expect(sent.headers["content-encoding"]).toBe("gzip");
		expect(sent.body().toString()).toBe(LINES);

		// A weak tag, which is for a file however it is encoded.
		const tag = sent.headers.etag!;
		expect(tag).toMatch(/^W\//);
		expect((await whole(alone, "/file")).headers.etag).toBe(tag);

		const byTag = await whole(compressed, "/file", {
			headers: { "if-none-match": tag },
		});
		expect(byTag.status).toBe(304);
		expect(byTag.sent).toBe(0);

		const byDate = await whole(compressed, "/file", {
			headers: { "if-modified-since": sent.headers["last-modified"]! },
		});
		expect(byDate.status).toBe(304);
	});

	test("a part of a file that is small is sent as it is", async () => {
		const part = await whole(compressed, "/file", {
			headers: { range: "bytes=0-9" },
		});
		expect(part.status).toBe(206);
		expect(part.headers["content-range"]).toBe(
			`bytes 0-9/${String(LINES.length)}`,
		);
		expect(part.headers["content-length"]).toBe("10");
		expect(part.headers["content-encoding"]).toBeUndefined();
		expect(part.body().toString()).toBe(LINES.slice(0, 10));
	});

	test("what the app has encoded itself is left alone", async () => {
		const own = await whole(compressed, "/own-encoding");
		expect(own.headers["content-encoding"]).toBe("br");
		expect(own.body().toString()).toBe("encoded by the app ".repeat(100));
	});

	test("a body of 20 MiB that comes in pieces arrives whole", async () => {
		const big = await whole(compressed, "/big");
		expect(big.headers["content-encoding"]).toBe("gzip");

		const body = big.body();
		expect(body.byteLength).toBe(320 * PIECE.byteLength);
		expect(body.subarray(-PIECE.byteLength).equals(PIECE)).toBe(true);
	});

	test("a body that fails is cut off for the client, and reported", async () => {
		reported.length = 0;

		const broken = await ask(compressed, "/broken");
		expect(await broken.over).toBe(false);
		expect(reported).toHaveLength(1);
		expect((reported[0] as Error).message).toBe("on purpose");
	});

	test("a client that leaves is seen to leave, and its body is ended", async () => {
		const forever = await ask(compressed, "/forever");
		await until("something came", () => forever.sent > 0);
		forever.leave();

		await until("the app saw it", () => left.aborted && left.ended);
	});
});

describe.runIf(onNode)(
	"compression() in front of Bartok: what does not hold",
	() => {
		// The first piece is there when the app waits at its gate, and the
		// answer is whether the client has it then.
		async function firstBeforeLast(port: number, path: string) {
			release = undefined;
			const answer = await ask(port, path);
			await until("the app waits", () => release !== undefined);
			await sleep(200);
			const early = answer.body().toString().includes("first");

			release!();
			expect(await answer.over).toBe(true);
			const all = answer.body().toString();
			expect(all).toContain("first");
			expect(all).toContain("last");

			return { early, encoding: answer.headers["content-encoding"] };
		}

		test("a body that comes in pieces is held back until it is over", async () => {
			expect(await firstBeforeLast(alone, "/stream")).toEqual({
				early: true,
				encoding: undefined,
			});
			expect(await firstBeforeLast(compressed, "/stream")).toEqual({
				early: false,
				encoding: "gzip",
			});
		});

		test("and so are server-sent events that do not say `no-transform`, which are worth nothing then", async () => {
			expect(await firstBeforeLast(alone, "/events?transformed")).toEqual({
				early: true,
				encoding: undefined,
			});
			expect(await firstBeforeLast(compressed, "/events?transformed")).toEqual({
				early: false,
				encoding: "gzip",
			});
		});

		test("server-sent events say it, are left alone, and come as they are sent", async () => {
			expect(await firstBeforeLast(compressed, "/events")).toEqual({
				early: true,
				encoding: undefined,
			});
		});

		test("as the middleware of serve(), what comes in pieces comes as it is sent, compressed", async () => {
			expect(await firstBeforeLast(own, "/stream")).toEqual({
				early: true,
				encoding: "gzip",
			});
			expect(await firstBeforeLast(own, "/events?transformed")).toEqual({
				early: true,
				encoding: "gzip",
			});
			expect(await firstBeforeLast(own, "/events")).toEqual({
				early: true,
				encoding: undefined,
			});
		});

		test("and a body that is there whole is compressed as behind Connect", async () => {
			const large = await whole(own, "/large");
			expect(large.headers["content-encoding"]).toBe("gzip");
			expect(large.body().toString()).toBe(LARGE);

			const big = await whole(own, "/big");
			expect(big.body().byteLength).toBe(320 * PIECE.byteLength);

			reported.length = 0;
			const broken = await ask(own, "/broken");
			expect(await broken.over).toBe(false);
			expect(reported).toHaveLength(1);
		});

		// As behind Express: the range is one of the file as it is, and what
		// is sent is that part compressed, under a `content-range` that
		// speaks of the file.
		test("a part of a file that is large is compressed, part as it is", async () => {
			const part = await whole(compressed, "/file", {
				headers: { range: "bytes=0-4999" },
			});
			expect(part.status).toBe(206);
			expect(part.headers["content-range"]).toBe(
				`bytes 0-4999/${String(LINES.length)}`,
			);
			expect(part.headers["content-encoding"]).toBe("gzip");
			expect(part.body().toString()).toBe(LINES.slice(0, 5000));
		});
	},
);
