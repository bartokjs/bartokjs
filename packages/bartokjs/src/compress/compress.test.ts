import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	brotliDecompressSync,
	gunzipSync,
	zstdDecompressSync,
} from "node:zlib";
import { afterAll, describe, expect, test } from "vitest";
import { createFetchHandler } from "../adapter-fetch/fetch-handler.ts";
import { etag } from "../etag/etag.ts";
import { bartok } from "../http.ts";
import { BartokResponse, html, json, text } from "../response.ts";
import { serverSentEvents } from "../sse/index.ts";
import { file } from "../static/file.ts";
import { compress, compressible, type CompressOptions } from "./compress.ts";

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const BROWSER = "gzip, deflate, br, zstd";

// Rows that compress as the responses of an app do: about 200 bytes each.
const rows = (count: number) =>
	Array.from({ length: count }, (_, i) => ({
		id: i,
		slug: `link-${(i * 2654435761).toString(36)}`,
		url: `https://example.com/articles/${String(i)}`,
		title: `Article number ${String(i)}`,
		createdAt: new Date(1_700_000_000_000 + i * 86_400_000).toISOString(),
	}));
// Under the size that is compressed where it is, and over it.
const SOME = rows(20);
const MANY = rows(500);

const DECODERS = {
	gzip: gunzipSync,
	br: brotliDecompressSync,
	zstd: zstdDecompressSync,
};

// The body of a response as it was sent, and as it reads once it is
// decoded by what the response says.
async function sent(response: Response): Promise<{
	encoding: string | null;
	size: number;
	text: string;
}> {
	const bytes = new Uint8Array(await response.arrayBuffer());
	const encoding = response.headers.get("content-encoding");
	return {
		encoding,
		size: bytes.byteLength,
		text: decode(
			encoding === null
				? bytes
				: DECODERS[encoding as keyof typeof DECODERS](bytes),
		),
	};
}

// An app with `compress()` before one route, as a function of the Fetch
// API.
function serving(answer: () => unknown, options?: CompressOptions) {
	const app = bartok()
		.use(compress(options))
		.all("{+rest}", () => answer() as BartokResponse);
	const handle = createFetchHandler(app.createHandler());

	return (
		accept: string | null = BROWSER,
		init: RequestInit = {},
	): Promise<Response> =>
		Promise.resolve(
			handle(
				new Request("http://localhost/a", {
					...init,
					headers: accept === null ? {} : { "accept-encoding": accept },
				}),
			),
		);
}

describe("a body that is there whole", () => {
	test.each(["gzip", "br", "zstd"] as const)(
		"is compressed with %s for a client that accepts it alone",
		async (encoding) => {
			for (const value of [SOME, MANY]) {
				const response = await serving(() => json(value))(encoding);
				const body = await sent(response);

				expect(response.status).toBe(200);
				expect(body.encoding).toBe(encoding);
				expect(body.size).toBeLessThan(JSON.stringify(value).length / 2);
				expect(JSON.parse(body.text)).toEqual(value);
				expect(response.headers.get("content-type")).toBe("application/json");
				expect(response.headers.get("vary")).toBe("Accept-Encoding");
			}
		},
	);

	test("bytes, and the length that the response said is taken out", async () => {
		const bytes = encode(JSON.stringify(MANY));
		const response = await serving(
			() =>
				new BartokResponse(bytes, {
					headers: {
						"content-type": "application/json",
						"content-length": String(bytes.byteLength),
						"accept-ranges": "bytes",
					},
				}),
		)("gzip");
		const body = await sent(response);

		expect(body.encoding).toBe("gzip");
		expect(JSON.parse(body.text)).toEqual(MANY);
		expect(response.headers.get("content-length")).toBeNull();
		expect(response.headers.get("accept-ranges")).toBeNull();
	});

	test("a response of the Fetch API", async () => {
		const response = await serving(
			() =>
				new Response(JSON.stringify(MANY), {
					status: 201,
					headers: [
						["content-type", "application/json"],
						["set-cookie", "a=1"],
						["set-cookie", "b=2"],
					],
				}),
		)("br");
		const body = await sent(response);

		expect(response.status).toBe(201);
		expect(body.encoding).toBe("br");
		expect(JSON.parse(body.text)).toEqual(MANY);
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
	});

	test("an error's response is compressed like any other", async () => {
		const response = await serving(() => json(MANY, { status: 422 }))("gzip");

		expect(response.status).toBe(422);
		expect((await sent(response)).encoding).toBe("gzip");
	});
});

describe("the encoding", () => {
	const send = serving(() => json(MANY));
	const encodingFor = async (accept: string | null) =>
		(await send(accept)).headers.get("content-encoding");

	test("is the server's first among those that the client accepts equally", async () => {
		expect(await encodingFor(BROWSER)).toBe("zstd");
		expect(await encodingFor("gzip, deflate, br")).toBe("br");
		expect(await encodingFor("deflate, gzip")).toBe("gzip");
		expect(await encodingFor("GZIP")).toBe("gzip");
	});

	test("is the one that the client prefers", async () => {
		expect(await encodingFor("zstd;q=0.5, br;q=0.8, gzip")).toBe("gzip");
		expect(await encodingFor("zstd;q=0.5, br;q=0.8, gzip;q=0.1")).toBe("br");
	});

	test("is not one that the client excludes", async () => {
		expect(await encodingFor("zstd;q=0, br;q=0, gzip")).toBe("gzip");
		expect(await encodingFor("gzip;q=0")).toBeNull();
		expect(await encodingFor("*;q=0")).toBeNull();
	});

	test("is the server's first for a client that accepts any", async () => {
		expect(await encodingFor("*")).toBe("zstd");
		expect(await encodingFor("zstd;q=0, *")).toBe("br");
	});

	test("is none for a client that names none of them, or sends no header", async () => {
		for (const accept of ["identity", "deflate", "", null]) {
			const response = await send(accept);
			const body = await sent(response);

			expect(body.encoding).toBeNull();
			expect(JSON.parse(body.text)).toEqual(MANY);
			// The response still depends on the header.
			expect(response.headers.get("vary")).toBe("Accept-Encoding");
		}
	});

	test("is among the encodings of the option, in their order", async () => {
		const narrowed = serving(() => json(MANY), { encodings: ["gzip", "br"] });

		expect((await narrowed(BROWSER)).headers.get("content-encoding")).toBe(
			"gzip",
		);
		expect((await narrowed("zstd")).headers.get("content-encoding")).toBeNull();
	});

	test("has the level of the option", async () => {
		const size = async (level: number) =>
			(
				await sent(
					await serving(() => json(MANY), { levels: { gzip: level } })("gzip"),
				)
			).size;

		expect(await size(9)).toBeLessThan(await size(1));
	});
});

describe("what is left as it is", () => {
	// Sent as it was, without the encoding. `varies` says whether the
	// response was one that could have been compressed.
	async function untouched(
		response: Response,
		expected: string,
		varies: boolean,
	): Promise<void> {
		const body = await sent(response);

		expect(body.encoding).toBeNull();
		expect(body.text).toBe(expected);
		expect(response.headers.get("vary")).toBe(
			varies ? "Accept-Encoding" : null,
		);
	}

	const LARGE = JSON.stringify(MANY);

	test("a body under the threshold", async () => {
		await untouched(
			await serving(() => text("x".repeat(1023)))(),
			"x".repeat(1023),
			false,
		);
		expect(
			(await serving(() => text("x".repeat(1024)))()).headers.get(
				"content-encoding",
			),
		).toBe("zstd");

		const raised = serving(() => text(LARGE), { threshold: 1_000_000 });
		await untouched(await raised(), LARGE, false);
	});

	test("a response without a body", async () => {
		const response = await serving(
			() => new BartokResponse(null, { status: 204 }),
		)();

		expect(response.status).toBe(204);
		expect(response.headers.get("vary")).toBeNull();
	});

	test("a body that has an encoding", async () => {
		for (const encoding of ["br", "identity"]) {
			const response = await serving(
				() =>
					new BartokResponse(encode(LARGE), {
						headers: {
							"content-type": "application/json",
							"content-encoding": encoding,
						},
					}),
			)();

			expect(response.headers.get("content-encoding")).toBe(encoding);
			expect(response.headers.get("vary")).toBeNull();
			expect(decode(new Uint8Array(await response.arrayBuffer()))).toBe(LARGE);
		}
	});

	test("a response that says no-transform", async () => {
		for (const control of [
			"no-transform",
			"no-cache, No-Transform",
			"no-transform, max-age=60",
		]) {
			await untouched(
				await serving(() =>
					json(MANY, { headers: { "cache-control": control } }),
				)(),
				LARGE,
				false,
			);
		}

		// A directive that only has the word in it is another one.
		expect(
			(
				await serving(() =>
					json(MANY, { headers: { "cache-control": "x-no-transform-ever" } }),
				)()
			).headers.get("content-encoding"),
		).toBe("zstd");
	});

	test("a type that does not compress, and a response without one", async () => {
		await untouched(
			await serving(
				() =>
					new BartokResponse(LARGE, {
						headers: { "content-type": "image/png" },
					}),
			)(),
			LARGE,
			false,
		);
		await untouched(
			await serving(() => new BartokResponse(encode(LARGE)))(),
			LARGE,
			false,
		);
	});

	test("a part of a body", async () => {
		await untouched(
			await serving(
				() =>
					new BartokResponse(LARGE, {
						status: 206,
						headers: {
							"content-type": "application/json",
							"content-range": `bytes 0-${String(LARGE.length - 1)}/${String(LARGE.length)}`,
						},
					}),
			)(),
			LARGE,
			false,
		);
	});

	test("the answer to a HEAD, which still varies", async () => {
		const response = await serving(() => json(MANY))(BROWSER, {
			method: "HEAD",
		});

		expect(response.headers.get("content-encoding")).toBeNull();
		expect(response.headers.get("vary")).toBe("Accept-Encoding");
	});

	test("a stream of events", async () => {
		const app = bartok()
			.use(compress())
			.get("/events", ({ request }) =>
				serverSentEvents(request, {
					onOpen(peer) {
						peer.sendMessage("x".repeat(4096));
						peer.close();
					},
				}),
			);
		const response = await createFetchHandler(app.createHandler())(
			new Request("http://localhost/events", {
				headers: { "accept-encoding": BROWSER },
			}),
		);

		expect(response.headers.get("content-encoding")).toBeNull();
		expect(await response.text()).toContain("x".repeat(4096));
	});

	test("a Vary that the response has is added to, once", async () => {
		const response = await serving(() =>
			json(MANY, { headers: { vary: "Accept-Language" } }),
		)();

		expect(response.headers.get("vary")).toBe(
			"Accept-Language, Accept-Encoding",
		);

		const said = await serving(() =>
			json(MANY, { headers: { vary: "accept-encoding" } }),
		)();

		expect(said.headers.get("vary")).toBe("accept-encoding");
	});
});

describe("the types", () => {
	test("that compress by default", () => {
		for (const type of [
			"text/plain",
			"text/html; charset=utf-8",
			"TEXT/CSS",
			"application/json",
			"application/json;charset=utf-8",
			"application/javascript",
			"application/xml",
			"application/wasm",
			"application/problem+json",
			"application/vnd.devalue+json",
			"image/svg+xml",
			"application/atom+xml; charset=utf-8",
			"font/ttf",
		]) {
			expect(compressible(type), type).toBe(true);
		}
	});

	test("that do not", () => {
		for (const type of [
			null,
			undefined,
			"",
			"text/event-stream",
			"text/event-stream; charset=utf-8",
			"image/png",
			"image/jpeg",
			"font/woff2",
			"application/zip",
			"application/octet-stream",
			"application/jsonp",
			"video/mp4",
		]) {
			expect(compressible(type), String(type)).toBe(false);
		}
	});

	test("a filter decides in place of them", async () => {
		const options: CompressOptions = {
			filter: (response, ctx) =>
				ctx.request.path === "/a" &&
				response.headers.get("content-type") === "application/x-protobuf",
		};
		const made = serving(
			() =>
				new BartokResponse("x".repeat(5000), {
					headers: { "content-type": "application/x-protobuf" },
				}),
			options,
		);

		expect((await made()).headers.get("content-encoding")).toBe("zstd");
		expect(
			(await serving(() => json(MANY), options)()).headers.get(
				"content-encoding",
			),
		).toBeNull();
	});
});

describe("an entity tag", () => {
	test("that is strong becomes weak, and a weak one stays", async () => {
		const tagged = (tag: string) =>
			serving(() => json(MANY, { headers: { etag: tag } }));

		expect((await tagged('"v1"')()).headers.get("etag")).toBe('W/"v1"');
		expect((await tagged('W/"v1"')()).headers.get("etag")).toBe('W/"v1"');
		// Not compressed, so the tag is still of these bytes.
		expect((await tagged('"v1"')("identity")).headers.get("etag")).toBe('"v1"');
	});

	test("of etag() is that of the body before it is compressed", async () => {
		const app = bartok()
			.use(compress())
			.use(etag())
			.get("/a", () => json(MANY));
		const handle = createFetchHandler(app.createHandler());
		const ask = (headers: Record<string, string>) =>
			Promise.resolve(handle(new Request("http://localhost/a", { headers })));

		const plain = await ask({});
		const compressed = await ask({ "accept-encoding": "gzip" });
		const tag = plain.headers.get("etag");

		expect(tag).toMatch(/^W\//);
		expect(compressed.headers.get("etag")).toBe(tag);
		expect(compressed.headers.get("content-encoding")).toBe("gzip");

		const again = await ask({
			"accept-encoding": "gzip",
			"if-none-match": tag!,
		});

		expect(again.status).toBe(304);
		expect(again.headers.get("content-encoding")).toBeNull();
		expect(await again.text()).toBe("");
	});
});

describe("a body in pieces", () => {
	const PIECES = [
		"<!doctype html><title>Page</title>",
		"<p>one</p>",
		"<p>two</p>",
	];
	const page = (between: () => Promise<unknown>) =>
		new BartokResponse(
			(async function* () {
				for (const [i, piece] of PIECES.entries()) {
					if (i > 0) await between();
					yield encode(piece);
				}
			})(),
			{ headers: { "content-type": "text/html; charset=utf-8" } },
		);

	test.each(["gzip", "br", "zstd"] as const)(
		"is compressed with %s",
		async (encoding) => {
			const response = await serving(() => page(() => sleep(1)))(encoding);
			const body = await sent(response);

			expect(body.encoding).toBe(encoding);
			expect(body.text).toBe(PIECES.join(""));
			expect(response.headers.get("vary")).toBe("Accept-Encoding");
		},
	);

	test.each(["gzip", "br", "zstd"] as const)(
		"each piece is sent on before the next is made, with %s",
		async (encoding) => {
			// The body makes its next piece only when the test has read what
			// the piece before it compressed to.
			let allowed = 0;
			let waiting: (() => void) | undefined;
			const release = () => {
				if (waiting) {
					waiting();
					waiting = undefined;
				} else {
					allowed++;
				}
			};
			let made = 0;
			const response = await serving(() =>
				page(() => {
					made++;
					if (allowed > 0) {
						allowed--;
						return Promise.resolve();
					}
					return new Promise<void>((resolve) => {
						waiting = resolve;
					});
				}),
			)(encoding);
			const reader = response.body!.getReader();

			const first = await reader.read();
			expect(first.done).toBe(false);
			expect(first.value!.byteLength).toBeGreaterThan(0);
			expect(made).toBeLessThanOrEqual(1);

			release();
			const second = await reader.read();
			expect(second.done).toBe(false);

			release();
			const chunks = [first.value!, second.value!];
			for (;;) {
				const next = await reader.read();
				if (next.done) break;
				chunks.push(next.value);
			}

			const all = new Uint8Array(
				chunks.reduce((size, chunk) => size + chunk.byteLength, 0),
			);
			let at = 0;
			for (const chunk of chunks) {
				all.set(chunk, at);
				at += chunk.byteLength;
			}

			expect(decode(DECODERS[encoding](all))).toBe(PIECES.join(""));
		},
	);

	test("a large one, and a web stream", async () => {
		const large = JSON.stringify(rows(5000));
		const bytes = encode(large);
		const stream = () =>
			new ReadableStream<Uint8Array>({
				start(controller) {
					for (let at = 0; at < bytes.length; at += 10_000) {
						controller.enqueue(bytes.subarray(at, at + 10_000));
					}
					controller.close();
				},
			});

		for (const encoding of ["gzip", "br", "zstd"]) {
			const body = await sent(
				await serving(
					() =>
						new Response(stream(), {
							headers: { "content-type": "application/json" },
						}),
				)(encoding),
			);

			expect(body.encoding).toBe(encoding);
			expect(body.size).toBeLessThan(bytes.length / 2);
			expect(body.text).toBe(large);
		}
	});

	test("a length under the threshold leaves it as it is", async () => {
		const response = await serving(
			() =>
				new BartokResponse(
					(async function* () {
						yield encode("short");
					})(),
					{ headers: { "content-type": "text/plain", "content-length": "5" } },
				),
		)();

		expect(response.headers.get("content-encoding")).toBeNull();
		expect(await response.text()).toBe("short");
	});

	test("a body that fails ends the response with its error", async () => {
		const failure = new Error("on purpose");
		const reported: unknown[] = [];
		const app = bartok()
			.use(compress())
			.get(
				"/a",
				() =>
					new BartokResponse(
						(async function* () {
							yield encode("x".repeat(100));
							await sleep(1);
							throw failure;
						})(),
						{ headers: { "content-type": "text/html" } },
					),
			);
		const response = await createFetchHandler(app.createHandler(), {
			onUnhandledError: (error) => void reported.push(error),
		})(
			new Request("http://localhost/a", {
				headers: { "accept-encoding": "gzip" },
			}),
		);

		expect(response.headers.get("content-encoding")).toBe("gzip");
		await expect(response.arrayBuffer()).rejects.toBeDefined();
		expect(reported).toEqual([failure]);
	});

	test("a client that leaves is told to the body", async () => {
		let stopped = false;
		const response = await serving(
			() =>
				new BartokResponse(
					(async function* () {
						try {
							for (;;) {
								yield encode("x".repeat(100));
								await sleep(1);
							}
						} finally {
							stopped = true;
						}
					})(),
					{ headers: { "content-type": "text/plain" } },
				),
		)("gzip");
		const reader = response.body!.getReader();
		await reader.read();
		await reader.cancel();
		await sleep(10);

		expect(stopped).toBe(true);
	});

	describe("with streams: buffer", () => {
		const options: CompressOptions = { streams: "buffer" };

		test("is compressed once, to what the whole body compresses to", async () => {
			const whole = PIECES.join("").repeat(100);
			const pieces = () =>
				new BartokResponse(
					(async function* () {
						for (let i = 0; i < 100; i++) {
							yield encode(PIECES.join(""));
							if (i % 10 === 0) await sleep(0);
						}
					})(),
					{ headers: { "content-type": "text/html" } },
				);

			const buffered = await sent(await serving(pieces, options)("gzip"));
			const flushed = await sent(await serving(pieces)("gzip"));
			const once = await sent(await serving(() => html(whole))("gzip"));

			expect(buffered.encoding).toBe("gzip");
			expect(buffered.text).toBe(whole);
			expect(buffered.size).toBe(once.size);
			expect(buffered.size).toBeLessThan(flushed.size);
		});

		test("a body that turns out small is sent as it is", async () => {
			const response = await serving(() => page(() => sleep(1)), options)();

			expect(response.headers.get("content-encoding")).toBeNull();
			expect(response.headers.get("vary")).toBe("Accept-Encoding");
			expect(await response.text()).toBe(PIECES.join(""));
		});
	});
});

describe("a file", () => {
	const dir = mkdtempSync(join(tmpdir(), "bartok-compress-"));
	const path = join(dir, "rows.json");
	const content = JSON.stringify(rows(2000));
	writeFileSync(path, content);
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	const app = bartok()
		.use(compress())
		.get("/rows", ({ request }) => file(request, path));
	const handle = createFetchHandler(app.createHandler());
	const ask = (headers: Record<string, string>) =>
		Promise.resolve(handle(new Request("http://localhost/rows", { headers })));

	test("is compressed, and no longer says that it has ranges", async () => {
		const response = await ask({ "accept-encoding": "br" });
		const body = await sent(response);

		expect(body.encoding).toBe("br");
		expect(body.text).toBe(content);
		expect(response.headers.get("content-length")).toBeNull();
		expect(response.headers.get("accept-ranges")).toBeNull();
		expect(response.headers.get("etag")).toMatch(/^W\//);
	});

	test("a range of it is sent as it is", async () => {
		const response = await ask({
			"accept-encoding": "br",
			range: "bytes=0-1999",
		});

		expect(response.status).toBe(206);
		expect(response.headers.get("content-encoding")).toBeNull();
		expect(await response.text()).toBe(content.slice(0, 2000));
	});

	test("a copy that is still good gets a 304", async () => {
		const tag = (await ask({ "accept-encoding": "br" })).headers.get("etag")!;
		const response = await ask({
			"accept-encoding": "br",
			"if-none-match": tag,
		});

		expect(response.status).toBe(304);
	});
});
