import { createServer, request as nodeRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import {
	afterAll,
	afterEach,
	describe,
	expect,
	expectTypeOf,
	test,
	vi,
} from "vitest";
import { createFetchHandler } from "../adapter-fetch/fetch-handler.ts";
import { createNodeListener } from "../adapter-node/node-listener.ts";
import { NO_MATCH, type Handler } from "../composer.ts";
import { compress } from "../compress/compress.ts";
import { bartok, chain } from "../http.ts";
import type { BaseContext } from "../request.ts";
import {
	BartokResponse,
	json,
	text,
	type SerializedResponse,
} from "../response.ts";
import { weakTag } from "../etag/tag.ts";
import { file } from "../static/file.ts";
import { memoryCacheStore, type MemoryCacheStore } from "./memory-store.ts";
import { redisCacheStore } from "./redis-store.ts";
import { cache, type CacheInfo, type CacheOptions } from "./response-cache.ts";
import type { CachedResponse, CacheEntry, CacheStore } from "./store.ts";

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const bytes = (text: string) => new TextEncoder().encode(text);

// The time stands still, on a whole second: a `Date` header has no more.
const fakeDate = () =>
	vi.useFakeTimers({
		toFake: ["Date"],
		now: new Date("2026-12-09T12:00:00Z"),
	});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A handler as a function of the Fetch API, with what its requests gave it
// to wait for and what they reported.
function serving(app: {
	createHandler(): Handler<BaseContext, SerializedResponse, any>;
}) {
	const waits: Promise<unknown>[] = [];
	const reported: unknown[] = [];
	const handle = createFetchHandler(app.createHandler(), {
		waitUntil: (promise) => void waits.push(promise),
		onUnhandledError: (error) => void reported.push(error),
	});

	return {
		reported,
		send: async (path: string, init?: RequestInit): Promise<Response> =>
			handle(new Request(`http://localhost${path}`, init)),
		/** What is kept has been kept. */
		async settled(): Promise<void> {
			while (waits.length) await waits.shift();
		},
	};
}

// An app with one cached route that counts how often it was asked.
function counting(
	options: Partial<CacheOptions> = {},
	answer: (n: number, ctx: BaseContext) => unknown = (n) => text(`answer ${n}`),
) {
	const store = (options.storage as MemoryCacheStore) ?? memoryCacheStore();
	let asked = 0;

	const app = bartok()
		.use(cache({ storage: store, ttl: 60, ...options }))
		.all("{+rest}", (ctx) => answer(++asked, ctx) as BartokResponse);

	return { store, ...serving(app), asked: () => asked };
}

describe("a response that is kept", () => {
	test("is the answer to the next request, as it was, and says how old it is", async () => {
		fakeDate();
		const { send, settled, asked } = counting({}, (n) =>
			json({ n }, { status: 200, headers: { "x-made": "once", etag: '"1"' } }),
		);

		const first = await send("/a");
		expect(await first.json()).toEqual({ n: 1 });
		expect(first.headers.get("age")).toBeNull();
		await settled();

		vi.advanceTimersByTime(12_500);
		const second = await send("/a");

		expect(second.status).toBe(200);
		expect(await second.json()).toEqual({ n: 1 });
		expect(second.headers.get("content-type")).toBe("application/json");
		expect(second.headers.get("x-made")).toBe("once");
		expect(second.headers.get("etag")).toBe('"1"');
		expect(second.headers.get("age")).toBe("12");
		expect(Date.parse(second.headers.get("date")!)).toBeLessThanOrEqual(
			Date.now() - 12_000,
		);
		expect(asked()).toBe(1);

		// Each answer is a response of its own.
		expect(await (await send("/a")).json()).toEqual({ n: 1 });
		expect(asked()).toBe(1);
	});

	test("is kept under the path and the query string, or under what `key` says", async () => {
		const { send, settled, asked } = counting();

		for (const path of ["/a", "/a?x=1", "/a?x=2", "/b", "/a/"]) {
			await send(path);
			await settled();
		}
		expect(asked()).toBe(5);

		expect(await (await send("/a?x=1")).text()).toBe("answer 2");
		expect(asked()).toBe(5);

		const byPath = counting({ key: (ctx) => ctx.request.path });
		await byPath.send("/a?x=1");
		await byPath.settled();
		expect(await (await byPath.send("/a?x=2")).text()).toBe("answer 1");
	});

	test("is fresh for `ttl` seconds, and made again after them", async () => {
		fakeDate();
		const { send, settled, asked, store } = counting({ ttl: 10 });
		const setItem = vi.spyOn(store, "setItem");

		await send("/a");
		await settled();
		expect(setItem).toHaveBeenCalledWith("/a", expect.anything(), 10_000);

		vi.advanceTimersByTime(9999);
		expect(await (await send("/a")).text()).toBe("answer 1");

		vi.advanceTimersByTime(1);
		expect(await (await send("/a")).text()).toBe("answer 2");
		await settled();
		expect(await (await send("/a")).text()).toBe("answer 2");
		expect(asked()).toBe(2);
	});

	test("is taken out by asking the store", async () => {
		const { send, settled, store } = counting();

		await send("/a");
		await settled();
		store.removeItem("/a");

		expect(await (await send("/a")).text()).toBe("answer 2");
	});

	test("a time that is none is refused when the cache is made", () => {
		const storage = memoryCacheStore();

		for (const options of [{ ttl: 0 }, { ttl: NaN }, { ttl: 1, swr: -1 }]) {
			expect(() => cache({ storage, ...options })).toThrow(TypeError);
		}
	});
});

describe("the methods", () => {
	test("a `HEAD` is answered from what a `GET` left, and leaves nothing itself", async () => {
		const { send, settled, asked, store } = counting();

		const before = await send("/a", { method: "HEAD" });
		expect(before.status).toBe(200);
		await settled();
		expect(store.count).toBe(0);
		expect(asked()).toBe(1);

		await send("/a");
		await settled();

		const head = await send("/a", { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(head.headers.get("age")).toMatch(/^[01]$/);
		expect(asked()).toBe(2);
	});

	test("every other method goes through untouched", async () => {
		const { send, settled, asked, store } = counting();

		for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
			expect(await (await send("/a", { method })).text()).toMatch(/^answer/);
		}
		await settled();

		expect(asked()).toBe(5);
		expect(store.count).toBe(0);

		// And is not answered from what a `GET` left.
		await send("/a");
		await settled();
		expect(await (await send("/a", { method: "POST" })).text()).toBe(
			"answer 7",
		);
	});
});

describe("what is not kept", () => {
	async function keptAfter(
		answer: (n: number, ctx: BaseContext) => unknown,
		options: Partial<CacheOptions> = {},
	): Promise<boolean> {
		const { send, settled, store, reported } = counting(options, answer);

		await (await send("/a")).arrayBuffer();
		await settled();
		expect(reported).toEqual([]);

		return store.count === 1;
	}

	test("a status that is not 200, unless `shouldCache` says so, and never a part or a 304", async () => {
		expect(await keptAfter(() => text("ok"))).toBe(true);

		for (const status of [201, 204, 301, 404, 500]) {
			expect(
				await keptAfter(() => new BartokResponse(null, { status })),
				String(status),
			).toBe(false);
		}

		const shouldCache = vi.fn<NonNullable<CacheOptions["shouldCache"]>>(
			(response) => response.status < 500,
		);
		expect(
			await keptAfter(() => text("gone", { status: 404 }), { shouldCache }),
		).toBe(true);
		expect(
			await keptAfter(() => text("broken", { status: 500 }), { shouldCache }),
		).toBe(false);
		expect(shouldCache.mock.calls[0]![1].request.path).toBe("/a");

		for (const status of [206, 304]) {
			expect(
				await keptAfter(() => new BartokResponse(null, { status }), {
					shouldCache: () => true,
				}),
			).toBe(false);
		}
	});

	test("a response that sets a cookie, whatever `shouldCache` says", async () => {
		expect(
			await keptAfter(
				() => text("for one", { headers: { "set-cookie": "a=b" } }),
				{ shouldCache: () => true },
			),
		).toBe(false);
	});

	test("a response whose `Cache-Control` says `no-store` or `private`", async () => {
		const withControl = (value: string) =>
			keptAfter(() => text("x", { headers: { "cache-control": value } }));

		for (const value of [
			"no-store",
			"private",
			"Private, max-age=60",
			"max-age=60, NO-STORE",
			'max-age=0 , private="set-cookie"',
		]) {
			expect(await withControl(value), value).toBe(false);
		}

		for (const value of [
			"public, max-age=60",
			"no-cache",
			"max-age=0, must-revalidate",
			"x-private, no-storefront",
		]) {
			expect(await withControl(value), value).toBe(true);
		}
	});

	test("a response whose `Vary` names a header that the option does not", async () => {
		const varying = (value: string, vary?: string[]) =>
			keptAfter(() => text("x", { headers: { vary: value } }), { vary });

		expect(await varying("Accept-Language")).toBe(false);
		expect(await varying("*", ["accept-language"])).toBe(false);
		expect(await varying("Accept-Language, Origin", ["accept-language"])).toBe(
			false,
		);

		expect(await varying("accept-language", ["Accept-Language"])).toBe(true);
		expect(
			await varying(" Origin ,Accept-Language", ["accept-language", "origin"]),
		).toBe(true);
	});

	test("with `accept-encoding` in `vary`, a response whose coding is none that a key says", async () => {
		const encoded = (coding: string, vary?: string[]) =>
			keptAfter(() => text("x", { headers: { "content-encoding": coding } }), {
				vary,
			});

		for (const coding of ["zstd", "br", "gzip", "deflate", " GZip "]) {
			expect(await encoded(coding, ["Accept-Encoding"]), coding).toBe(true);
		}

		for (const coding of ["dcb", "compress", "gzip, br", ""]) {
			expect(await encoded(coding, ["accept-encoding"]), coding).toBe(false);
		}

		// Without it nothing is asked of the coding, as before.
		expect(await encoded("dcb")).toBe(true);
	});

	test("a body that is larger than `maxSize`, and a file", async () => {
		expect(await keptAfter(() => text("12345"), { maxSize: 5 })).toBe(true);
		expect(await keptAfter(() => text("123456"), { maxSize: 5 })).toBe(false);
		expect(
			await keptAfter(() => new BartokResponse(bytes("123456")), {
				maxSize: 5,
			}),
		).toBe(false);

		expect(
			await keptAfter((_n, ctx) =>
				file(ctx.request, fileURLToPath(import.meta.url)),
			),
		).toBe(false);
	});
});

describe("the headers of a request that a response depends on", () => {
	test("are a part of what it is kept under", async () => {
		const { send, settled, asked } = counting(
			{ vary: ["Accept-Language"] },
			(n, ctx) =>
				text(`${ctx.request.headers.get("accept-language")} ${n}`, {
					headers: { vary: "Accept-Language" },
				}),
		);
		const speaking = (language?: string) =>
			send("/a", language ? { headers: { "accept-language": language } } : {});

		for (const language of ["en", "fr", undefined]) {
			await speaking(language);
			await settled();
		}

		expect(await (await speaking("fr")).text()).toBe("fr 2");
		expect(await (await speaking("en")).text()).toBe("en 1");
		expect(await (await speaking()).text()).toBe("null 3");
		expect(asked()).toBe(3);
	});

	test("of `accept-encoding`, the codings that it accepts and not its spelling", async () => {
		const { send, settled, asked, store } = counting(
			{ vary: ["Accept-Encoding"] },
			(n) => text(`answer ${n}`, { headers: { vary: "Accept-Encoding" } }),
		);
		const accepting = async (encoding?: string) => {
			const response = await send(
				"/a",
				encoding === undefined
					? {}
					: { headers: { "accept-encoding": encoding } },
			);
			await settled();
			return response.text();
		};

		// Each row is one entry, whatever the header looks like.
		const rows = [
			["gzip", "gzip;q=0.5", "GZIP , identity", "gzip, zstd;q=0, x-new"],
			["gzip, br", "br, gzip", "br;q=0.1, gzip", "*, zstd;q=0, deflate;q=0"],
			[undefined, "", "identity", "x-new", "gzip;q=0", "gzip;q=7"],
			["*", "zstd, br, gzip, deflate", "deflate, *;q=0.2"],
		];

		for (const [index, row] of rows.entries()) {
			for (const encoding of row) {
				expect(await accepting(encoding), String(encoding)).toBe(
					`answer ${index + 1}`,
				);
			}
		}

		expect(asked()).toBe(4);
		expect(store.count).toBe(4);
	});

	test("with `compress()` after the cache, what is kept is compressed, once for each coding", async () => {
		const rows = Array.from({ length: 200 }, (_, id) => ({ id, name: "row" }));
		const store = memoryCacheStore();
		let asked = 0;
		const { send, settled } = serving(
			bartok()
				.use(cache({ storage: store, ttl: 60, vary: ["accept-encoding"] }))
				.use(compress())
				.get("/rows", () => (asked++, json(rows))),
		);

		const decoders = { br: brotliDecompressSync, gzip: gunzipSync };
		const answers: (string | null)[] = [];
		for (const accepted of [
			"gzip",
			"br, gzip",
			"gzip;q=0.9",
			"gzip, br",
			undefined,
			"identity",
		]) {
			const response = await send(
				"/rows",
				accepted === undefined
					? {}
					: { headers: { "accept-encoding": accepted } },
			);
			await settled();

			const coding = response.headers.get("content-encoding");
			const body = Buffer.from(await response.arrayBuffer());
			const decoded =
				coding === null
					? body
					: decoders[coding as keyof typeof decoders](body);

			expect(JSON.parse(decoded.toString()), String(accepted)).toEqual(rows);
			expect(response.headers.get("vary")).toBe("Accept-Encoding");
			answers.push(coding);
		}

		expect(answers).toEqual(["gzip", "br", "gzip", "br", null, null]);
		expect(asked).toBe(3);
		expect(store.count).toBe(3);
	});

	test("with `compress()` after the cache and no `accept-encoding` in `vary`, nothing is kept", async () => {
		const rows = Array.from({ length: 200 }, (_, id) => ({ id, name: "row" }));
		const store = memoryCacheStore();
		const { send, settled } = serving(
			bartok()
				.use(cache({ storage: store, ttl: 60 }))
				.use(compress())
				.get("/rows", () => json(rows)),
		);

		await (await send("/rows")).arrayBuffer();
		await settled();

		expect(store.count).toBe(0);
	});
});

describe("a body that is a stream", () => {
	const streams: Record<string, () => unknown> = {
		"a generator": () =>
			new BartokResponse(
				(async function* () {
					yield bytes("Hello, ");
					await sleep(1);
					yield bytes("stream");
				})(),
				{ headers: { "content-type": "text/plain" } },
			),
		"a web stream": () =>
			new BartokResponse(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(bytes("Hello, "));
						controller.enqueue(bytes("stream"));
						controller.close();
					},
				}),
				{ headers: { "content-type": "text/plain" } },
			),
		"a stream of Node": () =>
			new BartokResponse(Readable.from([bytes("Hello, "), bytes("stream")]), {
				headers: { "content-type": "text/plain" },
			}),
		"a response of the Fetch API": () =>
			new Response("Hello, stream", {
				headers: { "content-type": "text/plain" },
			}),
	};

	test.each(Object.keys(streams))(
		"%s is kept while it is sent, and is whole in the next answer",
		async (kind) => {
			const { send, settled, asked, store } = counting({}, streams[kind]!);

			const first = await send("/a");
			expect(store.count).toBe(0);
			expect(await first.text()).toBe("Hello, stream");
			await settled();

			const kept = store.getItem("/a") as CacheEntry<CachedResponse>;
			expect(kept.value.body).toEqual(bytes("Hello, stream"));

			const second = await send("/a");
			expect(await second.text()).toBe("Hello, stream");
			expect(second.headers.get("content-type")).toBe("text/plain");
			expect(second.headers.get("age")).toMatch(/^[01]$/);
			expect(asked()).toBe(1);
		},
	);

	test("one that is larger than `maxSize` is sent whole and not kept", async () => {
		const { send, settled, store } = counting(
			{ maxSize: 10 },
			streams["a generator"]!,
		);

		expect(await (await send("/a")).text()).toBe("Hello, stream");
		await settled();

		expect(store.count).toBe(0);
	});

	test("one whose client leaves is not kept", async () => {
		const { send, settled, store } = counting(
			{},
			() =>
				new BartokResponse(
					(async function* () {
						yield bytes("a");
						await sleep(20);
						yield bytes("b");
					})(),
				),
		);

		const response = await send("/a");
		const reader = response.body!.getReader();
		await reader.read();
		await reader.cancel();
		await settled();

		expect(store.count).toBe(0);
	});

	test("what is done to the response after the cache is for that request, and not kept", async () => {
		const store = memoryCacheStore();
		const app = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-request", "one");
			})
			.use(cache({ storage: store, ttl: 60 }))
			.get("/a", streams["a generator"]! as () => BartokResponse);
		const { send, settled } = serving(app);

		const first = await send("/a");
		expect(first.headers.get("x-request")).toBe("one");
		await first.text();
		await settled();

		const kept = store.getItem("/a") as CacheEntry<CachedResponse>;
		expect(kept.value.headers.map(([name]) => name)).toEqual([
			"content-type",
			"date",
			"etag",
		]);
	});

	test("one that nobody reads or drops is given up after a while, and what waits for it goes on", async () => {
		vi.useFakeTimers();
		const store = memoryCacheStore();
		let asked = 0;
		const app = bartok()
			// Another response, and the one with the stream is left as it is.
			.afterSerialization(() =>
				asked === 1 ? new BartokResponse("another") : undefined,
			)
			.use(cache({ storage: store, ttl: 60 }))
			.get("/a", () => {
				asked++;
				return new BartokResponse(
					new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(bytes(`stream ${asked}`));
							controller.close();
						},
					}),
				);
			});
		const { send, settled } = serving(app);

		expect(await (await send("/a")).text()).toBe("another");

		let second: string | undefined;
		void send("/a").then(async (response) => {
			second = await response.text();
		});
		await vi.advanceTimersByTimeAsync(29_000);
		expect(second).toBeUndefined();
		expect(asked).toBe(1);

		await vi.advanceTimersByTimeAsync(1001);
		expect(second).toBe("stream 2");
		await settled();
		expect(store.count).toBe(1);
	});
});

describe("a response that is no longer fresh", () => {
	// A route that answers when it is told to.
	function slow(options: Partial<CacheOptions>) {
		const gates: (() => void)[] = [];
		const made = counting({ ttl: 10, ...options }, async (n) => {
			if (n > 1) await new Promise<void>((resolve) => gates.push(resolve));
			return text(`answer ${n}`);
		});

		return { ...made, open: () => gates.shift()!() };
	}

	test("with `background: false`, is given within `swr` to all but one request, which has a new one made and waits for it", async () => {
		fakeDate();
		const { send, settled, asked, open } = slow({
			swr: 60,
			background: false,
		});

		await send("/a");
		await settled();
		vi.advanceTimersByTime(15_000);

		const paying = send("/a");
		await sleep(5);
		expect(asked()).toBe(2);

		// The others have the old one, and no route is asked for them.
		for (let i = 0; i < 3; i++) {
			const stale = await send("/a");
			expect(await stale.text()).toBe("answer 1");
			expect(stale.headers.get("age")).toBe("15");
		}
		const head = await send("/a", { method: "HEAD" });
		expect(head.headers.get("age")).toBe("15");
		expect(asked()).toBe(2);

		open();
		expect(await (await paying).text()).toBe("answer 2");
		await settled();

		const fresh = await send("/a");
		expect(await fresh.text()).toBe("answer 2");
		expect(fresh.headers.get("age")).toBe("0");
		expect(asked()).toBe(2);
	});

	test("is kept for the two times together, and is not given after them", async () => {
		fakeDate();
		const { send, settled, asked, store } = counting({ ttl: 10, swr: 20 });
		const setItem = vi.spyOn(store, "setItem");

		await send("/a");
		await settled();
		expect(setItem).toHaveBeenCalledWith("/a", expect.anything(), 30_000);

		// A store that keeps for longer than it was asked to.
		vi.spyOn(store, "getItem").mockReturnValue(setItem.mock.calls[0]![1]);
		vi.advanceTimersByTime(30_001);

		expect(await (await send("/a")).text()).toBe("answer 2");
		expect(asked()).toBe(2);
	});

	test("a `HEAD` has the old one and has nothing made", async () => {
		fakeDate();
		const { send, settled, asked } = counting({ ttl: 10, swr: 60 });

		await send("/a");
		await settled();
		vi.advanceTimersByTime(15_000);

		const head = await send("/a", { method: "HEAD" });
		expect(head.headers.get("age")).toBe("15");
		expect(asked()).toBe(1);
	});

	test("with `xfetchBeta`, the request that draws the lot has a fresh one made again", async () => {
		fakeDate();
		const { send, settled, asked, store } = counting(
			{ ttl: 10, xfetchBeta: 1 },
			(n) => {
				// It takes 100 ms to make.
				vi.advanceTimersByTime(100);
				return text(`answer ${n}`);
			},
		);
		const setItem = vi.spyOn(store, "setItem");

		await send("/a");
		await settled();
		// Kept for longer, by five times what it took.
		expect(setItem).toHaveBeenCalledWith("/a", expect.anything(), 10_500);
		vi.advanceTimersByTime(9800);

		vi.spyOn(Math, "random").mockReturnValue(0.99);
		expect(await (await send("/a")).text()).toBe("answer 1");
		expect(asked()).toBe(1);

		vi.spyOn(Math, "random").mockReturnValue(1e-10);
		const head = await send("/a", { method: "HEAD" });
		expect(head.headers.get("age")).toBe("9");
		expect(asked()).toBe(1);

		expect(await (await send("/a")).text()).toBe("answer 2");
		expect(asked()).toBe(2);
	});
});

describe("a response that is made again behind the answer", () => {
	// A route that answers when it is told to, after its first answer.
	function slow(
		options: Partial<CacheOptions>,
		answer: (n: number) => unknown = (n) => text(`answer ${n}`),
	) {
		const gates: (() => void)[] = [];
		const made = counting({ ttl: 10, swr: 60, ...options }, async (n) => {
			if (n > 1) await new Promise<void>((resolve) => gates.push(resolve));
			return answer(n);
		});

		return { ...made, open: () => gates.shift()!() };
	}

	// One response is kept, and no longer fresh.
	async function stale(made: ReturnType<typeof slow>) {
		fakeDate();
		// Read, for a body that is kept while it is sent.
		await (await made.send("/a")).text();
		await made.settled();
		vi.advanceTimersByTime(15_000);
	}

	test("the request that has it made is answered with the old one, as everybody is", async () => {
		const made = slow({});
		const { send, settled, asked, open } = made;
		await stale(made);

		const first = await send("/a");
		expect(await first.text()).toBe("answer 1");
		expect(first.headers.get("age")).toBe("15");
		// The route was asked, behind that answer.
		expect(asked()).toBe(2);

		// And once: the others have the old one too.
		for (let i = 0; i < 3; i++) {
			expect(await (await send("/a")).text()).toBe("answer 1");
		}
		expect(asked()).toBe(2);

		// What the request gave to wait for is the new one being kept.
		open();
		await settled();

		const fresh = await send("/a");
		expect(await fresh.text()).toBe("answer 2");
		expect(fresh.headers.get("age")).toBe("0");
		expect(asked()).toBe(2);
		expect(made.reported).toEqual([]);
	});

	test("`onResponse` sees the old one that was given, and not the one that nobody is sent", async () => {
		const seen: CacheInfo[] = [];
		const made = slow({ onResponse: (_, info) => void seen.push(info) });
		await stale(made);
		seen.length = 0;

		await made.send("/a");
		made.open();
		await made.settled();
		expect(seen).toEqual([{ hit: true, stale: true }]);
	});

	test("a body that is a stream is read to be kept, since nobody else reads it", async () => {
		for (const body of [
			(n: number) =>
				(async function* () {
					yield bytes("made ");
					await sleep(1);
					yield bytes(String(n));
				})(),
			(n: number) =>
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(bytes("made "));
						controller.enqueue(bytes(String(n)));
						controller.close();
					},
				}),
		]) {
			const made = slow({}, (n) => new BartokResponse(body(n)));
			await stale(made);

			expect(await (await made.send("/a")).text()).toBe("made 1");
			made.open();
			await made.settled();

			expect(await (await made.send("/a")).text()).toBe("made 2");
			expect(made.asked()).toBe(2);
			vi.useRealTimers();
		}
	});

	test("a body that is too large is not kept, and is told that it will not be read on", async () => {
		let closed = false;
		const made = slow(
			{ maxSize: 10 },
			(n) =>
				new BartokResponse(
					n === 1
						? "small"
						: (async function* () {
								try {
									for (;;) yield bytes("0123456789");
								} finally {
									closed = true;
								}
							})(),
				),
		);
		await stale(made);

		expect(await (await made.send("/a")).text()).toBe("small");
		made.open();
		await made.settled();

		expect(closed).toBe(true);
		// The old one is what there is, and the next has one made again.
		expect(await (await made.send("/a")).text()).toBe("small");
		expect(made.asked()).toBe(3);
		made.open();
		await made.settled();
	});

	test("what cannot be kept leaves the old one, and its body is not left open", async () => {
		let closed = false;
		const made = slow(
			{},
			(n) =>
				new BartokResponse(
					n === 1
						? "kept"
						: (async function* () {
								try {
									yield bytes("never read");
								} finally {
									closed = true;
								}
							})(),
					{ status: n === 1 ? 200 : 503 },
				),
		);
		await stale(made);

		expect((await made.send("/a")).status).toBe(200);
		made.open();
		await made.settled();
		// A body that was never read has nothing to close: it was told.
		expect(closed).toBe(false);

		const again = await made.send("/a");
		expect(await again.text()).toBe("kept");
		expect(made.asked()).toBe(3);
		made.open();
		await made.settled();
		expect(made.reported).toEqual([]);
	});

	test("a route that throws behind the answer is reported as ever, and the old one stays", async () => {
		const made = slow({}, (n) => {
			if (n > 1) throw new Error("boom");
			return text("kept");
		});
		await stale(made);

		expect(await (await made.send("/a")).text()).toBe("kept");
		made.open();
		await made.settled();
		expect(made.reported).toEqual([new Error("boom")]);
		expect(await (await made.send("/a")).text()).toBe("kept");
	});

	test("a route that declines behind the answer keeps nothing and fails nothing", async () => {
		const made = slow({}, (n) => (n > 1 ? NO_MATCH : text("kept")));
		await stale(made);

		const first = await made.send("/a");
		expect(first.status).toBe(200);
		expect(await first.text()).toBe("kept");
		made.open();
		await made.settled();
		await sleep(5);
		expect(made.reported).toEqual([]);

		// The next one has it made again, and is answered all the same.
		expect(await (await made.send("/a")).text()).toBe("kept");
		expect(made.asked()).toBe(3);
		made.open();
		await made.settled();
	});

	test("a route that does not wait answers with the new one: nothing is behind it", async () => {
		fakeDate();
		const { send, settled, asked } = counting({ ttl: 10, swr: 60 });
		await send("/a");
		await settled();
		vi.advanceTimersByTime(15_000);

		const response = await send("/a");
		expect(await response.text()).toBe("answer 2");
		expect(response.headers.get("age")).toBe(null);
		expect(asked()).toBe(2);
	});

	test("and such a one is sent as any that is made: its body to the client, and `onResponse` sees it", async () => {
		fakeDate();
		const seen: CacheInfo[] = [];
		const { send, settled, asked } = counting(
			{ ttl: 10, swr: 60, onResponse: (_, info) => void seen.push(info) },
			(n) =>
				new BartokResponse(
					(async function* () {
						yield bytes("made ");
						await sleep(1);
						yield bytes(String(n));
					})(),
				),
		);
		await (await send("/a")).text();
		await settled();
		vi.advanceTimersByTime(15_000);
		seen.length = 0;

		// The body is the client's to read, and is kept while it is read.
		expect(await (await send("/a")).text()).toBe("made 2");
		expect(seen).toEqual([{ hit: false, stale: false }]);
		await settled();

		expect(await (await send("/a")).text()).toBe("made 2");
		expect(asked()).toBe(2);
	});

	test("with `xfetchBeta` and `background: false`, the request that draws the lot waits for its own", async () => {
		const made = slow({ swr: 0, xfetchBeta: 1, background: false });
		fakeDate();
		vi.spyOn(Math, "random").mockReturnValue(0.99);
		await made.send("/a");
		await made.settled();
		const kept = made.store.getItem("/a") as CacheEntry<CachedResponse>;
		kept.delta = 100;
		vi.advanceTimersByTime(9_950);

		vi.spyOn(Math, "random").mockReturnValue(1e-10);
		const drawn = made.send("/a");
		await sleep(5);
		made.open();
		expect(await (await drawn).text()).toBe("answer 2");
	});

	test("with `xfetchBeta`, the request that draws the lot is answered with the one that is kept", async () => {
		const made = slow({ swr: 0, xfetchBeta: 1 });
		fakeDate();
		vi.spyOn(Math, "random").mockReturnValue(0.99);
		await made.send("/a");
		await made.settled();
		// A store keeps how long a response took, which is nothing here.
		const kept = made.store.getItem("/a") as CacheEntry<CachedResponse>;
		kept.delta = 100;
		vi.advanceTimersByTime(9_950);

		vi.spyOn(Math, "random").mockReturnValue(1e-10);
		const drawn = await made.send("/a");
		expect(await drawn.text()).toBe("answer 1");
		expect(made.asked()).toBe(2);

		made.open();
		await made.settled();
		expect(await (await made.send("/a")).text()).toBe("answer 2");
	});

	test("what a hook before the cache gives back waits for the run behind the answer", async () => {
		const order: string[] = [];
		const gates: (() => void)[] = [];
		let asked = 0;
		const app = bartok()
			.onCleanup(() => void order.push("given back"))
			.use(
				cache({
					storage: memoryCacheStore(),
					ttl: 10,
					swr: 60,
				}),
			)
			.get("/a", async () => {
				if (++asked > 1) {
					await new Promise<void>((resolve) => gates.push(resolve));
					order.push("made");
				}

				return text(`answer ${asked}`);
			});
		const { send, settled } = serving(app);

		fakeDate();
		await send("/a");
		await settled();
		vi.advanceTimersByTime(15_000);
		order.length = 0;

		expect(await (await send("/a")).text()).toBe("answer 1");
		order.push("answered");
		gates.shift()!();
		await settled();
		await sleep(5);

		expect(order).toEqual(["answered", "made", "given back"]);
	});
});

describe("a request that has what is kept already", () => {
	test("gets a 304 without a body, by the tag that the response was kept with", async () => {
		fakeDate();
		const { send, settled, asked, store } = counting({}, (n) =>
			json(
				{ n },
				{ headers: { "cache-control": "max-age=0", "x-made": "once" } },
			),
		);

		// The response that is made has the tag too.
		const first = await send("/a");
		const tag = first.headers.get("etag")!;
		expect(tag).toBe(weakTag('{"n":1}'));
		expect(await first.json()).toEqual({ n: 1 });
		await settled();
		expect(
			(store.getItem("/a") as CacheEntry<CachedResponse>).value.headers,
		).toContainEqual(["etag", tag]);

		vi.advanceTimersByTime(12_500);
		const same = await send("/a", { headers: { "if-none-match": tag } });
		expect(same.status).toBe(304);
		expect(await same.text()).toBe("");
		expect(same.headers.get("etag")).toBe(tag);
		expect(same.headers.get("age")).toBe("12");
		expect(same.headers.get("cache-control")).toBe("max-age=0");
		expect(same.headers.get("x-made")).toBe("once");
		expect(same.headers.get("date")).not.toBeNull();
		expect(same.headers.get("content-type")).toBeNull();
		expect(same.headers.get("content-length")).toBeNull();

		// Another tag, or none, gets the whole of it, and so does the next.
		const other = await send("/a", { headers: { "if-none-match": '"other"' } });
		expect(other.status).toBe(200);
		expect(await other.json()).toEqual({ n: 1 });
		expect(other.headers.get("content-type")).toBe("application/json");
		expect(await (await send("/a")).json()).toEqual({ n: 1 });

		const head = await send("/a", {
			method: "HEAD",
			headers: { "if-none-match": `"other", ${tag}` },
		});
		expect(head.status).toBe(304);
		expect(asked()).toBe(1);
	});

	test("also the request for which the response is made, and the response is kept all the same", async () => {
		const { send, settled, asked } = counting({}, () => text("hello"));

		const first = await send("/a", {
			headers: { "if-none-match": weakTag("hello") },
		});
		expect(first.status).toBe(304);
		expect(await first.text()).toBe("");
		expect(first.headers.get("etag")).toBe(weakTag("hello"));
		await settled();

		const second = await send("/a");
		expect(second.status).toBe(200);
		expect(await second.text()).toBe("hello");
		expect(asked()).toBe(1);
	});

	test("the tag of a route is kept as it is, and compared", async () => {
		const { send, settled, asked } = counting({}, () =>
			text("hello", { headers: { etag: '"version-7"' } }),
		);

		expect((await send("/a")).headers.get("etag")).toBe('"version-7"');
		await settled();

		const same = await send("/a", {
			headers: { "if-none-match": 'W/"version-7"' },
		});
		expect(same.status).toBe(304);
		expect(same.headers.get("etag")).toBe('"version-7"');
		expect(
			(await send("/a", { headers: { "if-none-match": weakTag("hello") } }))
				.status,
		).toBe(200);
		expect(asked()).toBe(1);
	});

	test("by its `Last-Modified`, for a request that has no tag", async () => {
		const { send, settled, asked } = counting({ etag: () => '"made"' }, () =>
			text("hello", {
				headers: { "last-modified": "Wed, 09 Dec 2026 12:00:00 GMT" },
			}),
		);
		await send("/a");
		await settled();

		const same = await send("/a", {
			headers: { "if-modified-since": "Wed, 09 Dec 2026 12:00:00 GMT" },
		});
		expect(same.status).toBe(304);
		expect(same.headers.get("last-modified")).toBe(
			"Wed, 09 Dec 2026 12:00:00 GMT",
		);

		const earlier = await send("/a", {
			headers: { "if-modified-since": "Wed, 09 Dec 2026 11:59:59 GMT" },
		});
		expect(earlier.status).toBe(200);

		// A tag says more: the date is not asked.
		const other = await send("/a", {
			headers: {
				"if-none-match": '"other"',
				"if-modified-since": "Wed, 09 Dec 2026 12:00:00 GMT",
			},
		});
		expect(other.status).toBe(200);
		expect(asked()).toBe(1);
	});

	test("a body that is a stream has its tag once it is kept: the first response has none", async () => {
		const { send, settled, asked } = counting(
			{},
			() =>
				new BartokResponse(
					(async function* () {
						yield bytes("Hello, ");
						await sleep(1);
						yield bytes("stream");
					})(),
				),
		);

		const first = await send("/a", { headers: { "if-none-match": "*" } });
		expect(first.status).toBe(200);
		expect(first.headers.get("etag")).toBeNull();
		expect(await first.text()).toBe("Hello, stream");
		await settled();

		const second = await send("/a");
		expect(second.headers.get("etag")).toBe(weakTag("Hello, stream"));
		expect(await second.text()).toBe("Hello, stream");

		const third = await send("/a", {
			headers: { "if-none-match": weakTag("Hello, stream") },
		});
		expect(third.status).toBe(304);
		expect(asked()).toBe(1);
	});

	test("a stream with the tag of its route is read by the cache when its request gets a 304", async () => {
		let read = 0;
		const { send, settled, asked } = counting(
			{},
			() =>
				new BartokResponse(
					(async function* () {
						read++;
						yield bytes("Hello, ");
						await sleep(1);
						yield bytes("stream");
					})(),
					{ headers: { etag: '"1"', "content-type": "text/plain" } },
				),
		);

		const first = await send("/a", { headers: { "if-none-match": '"1"' } });
		expect(first.status).toBe(304);
		expect(await first.text()).toBe("");
		expect(first.headers.get("content-type")).toBeNull();
		await settled();
		expect(read).toBe(1);

		const second = await send("/a");
		expect(second.status).toBe(200);
		expect(second.headers.get("content-type")).toBe("text/plain");
		expect(await second.text()).toBe("Hello, stream");
		expect(asked()).toBe(1);
	});

	test("a response of the Fetch API is kept with a tag as well", async () => {
		const { send, settled } = counting({}, () => new Response("hello"));

		await (await send("/a")).text();
		await settled();

		const second = await send("/a");
		expect(second.headers.get("etag")).toBe(weakTag("hello"));
		expect(
			(await send("/a", { headers: { "if-none-match": weakTag("hello") } }))
				.status,
		).toBe(304);
	});

	test("only a 200 has a tag made, and is compared", async () => {
		const { send, settled, store } = counting({ shouldCache: () => true }, () =>
			text("no such thing", { status: 404, headers: { etag: '"1"' } }),
		);

		const first = await send("/a");
		expect(first.status).toBe(404);
		await settled();
		expect(store.count).toBe(1);

		const second = await send("/a", { headers: { "if-none-match": '"1"' } });
		expect(second.status).toBe(404);
		expect(await second.text()).toBe("no such thing");

		const plain = counting({ shouldCache: () => true }, () =>
			text("gone", { status: 410 }),
		);
		expect((await plain.send("/a")).headers.get("etag")).toBeNull();
	});

	test("with `etag: false` nothing has a tag made, and no request is asked what it has", async () => {
		const plain = counting({ etag: false }, () => text("hello"));
		expect((await plain.send("/a")).headers.get("etag")).toBeNull();
		await plain.settled();
		const again = await plain.send("/a", {
			headers: { "if-none-match": weakTag("hello") },
		});
		expect(again.status).toBe(200);
		expect(again.headers.get("etag")).toBeNull();

		const tagged = counting({ etag: false }, () =>
			text("hello", { headers: { etag: '"1"' } }),
		);
		await tagged.send("/a");
		await tagged.settled();
		const same = await tagged.send("/a", {
			headers: { "if-none-match": '"1"' },
		});
		expect(same.status).toBe(200);
		expect(await same.text()).toBe("hello");
	});

	test("a function makes the tag in place of `weakTag`", async () => {
		const { send, settled } = counting(
			{ etag: (body) => `"${typeof body}-${body.length}"` },
			() => text("hello"),
		);

		expect((await send("/a")).headers.get("etag")).toBe('"string-5"');
		await settled();
		expect(
			(await send("/a", { headers: { "if-none-match": '"string-5"' } })).status,
		).toBe(304);
	});

	test("`onResponse` sees the 304", async () => {
		const seen: [number, CacheInfo][] = [];
		const { send, settled } = counting(
			{
				onResponse(response, info) {
					seen.push([response.status, info]);
					response.headers.set("x-seen", String(response.status));
				},
			},
			() => text("hello"),
		);

		await send("/a");
		await settled();
		const same = await send("/a", {
			headers: { "if-none-match": weakTag("hello") },
		});
		expect(same.status).toBe(304);
		expect(same.headers.get("x-seen")).toBe("304");
		expect(seen).toEqual([
			[200, { hit: false, stale: false }],
			[304, { hit: true, stale: false }],
		]);

		// What one request was given does not change what the next gets.
		const whole = await send("/a");
		expect(whole.status).toBe(200);
		expect(whole.headers.get("content-type")).toMatch(/^text\/plain/);
		expect(await whole.text()).toBe("hello");
	});

	test("a store that gives another object each time is answered from as well", async () => {
		const kept = new Map<string, string>();
		const storage: CacheStore<CacheEntry<CachedResponse>> = {
			getItem: (key) => {
				const value = kept.get(key);
				return value === undefined
					? undefined
					: (JSON.parse(value) as CacheEntry<CachedResponse>);
			},
			setItem: (key, value) => void kept.set(key, JSON.stringify(value)),
		};
		const { send, settled, asked } = counting(
			{ storage: storage as never },
			() => text("hello"),
		);

		await send("/a");
		await settled();
		for (let i = 0; i < 2; i++) {
			const same = await send("/a", {
				headers: { "if-none-match": weakTag("hello") },
			});
			expect(same.status).toBe(304);
		}
		expect(await (await send("/a")).text()).toBe("hello");
		expect(asked()).toBe(1);
	});

	test("within `swr` too, and what is made again behind the answer has its tag", async () => {
		fakeDate();
		const bodies = ["one", "one", "two"];
		const { send, settled, asked } = counting({ ttl: 10, swr: 60 }, (n) =>
			text(bodies[n - 1]!),
		);

		await send("/a");
		await settled();

		// No longer fresh: the old one is still what the request has, and a
		// new one is made, which is the same.
		vi.advanceTimersByTime(15_000);
		const stale = await send("/a", {
			headers: { "if-none-match": weakTag("one") },
		});
		expect(stale.status).toBe(304);
		await settled();
		expect(asked()).toBe(2);

		// So the next request has that one already, too.
		const fresh = await send("/a", {
			headers: { "if-none-match": weakTag("one") },
		});
		expect(fresh.status).toBe(304);
		expect(fresh.headers.get("age")).toBe("0");

		// Until what is made is something else.
		vi.advanceTimersByTime(15_000);
		await send("/a");
		await settled();
		expect(asked()).toBe(3);
		const changed = await send("/a", {
			headers: { "if-none-match": weakTag("one") },
		});
		expect(changed.status).toBe(200);
		expect(changed.headers.get("etag")).toBe(weakTag("two"));
		expect(await changed.text()).toBe("two");
	});
});

describe("requests at the same time for what is not kept", () => {
	function gated(
		options: Partial<CacheOptions> = {},
		answer: (n: number) => unknown = (n) => text(`answer ${n}`),
	) {
		const gates: (() => void)[] = [];
		const made = counting(options, async (n) => {
			await new Promise<void>((resolve) => gates.push(resolve));
			return answer(n);
		});

		return {
			...made,
			waiting: () => gates.length,
			open: () => {
				for (const gate of gates.splice(0)) gate();
			},
		};
	}

	const texts = (responses: Response[]) =>
		Promise.all(responses.map((response) => response.text()));

	test("wait for the one that is making it, and are answered with what it made", async () => {
		const { send, asked, waiting, open } = gated();

		const all = [send("/a"), send("/a"), send("/a"), send("/b")];
		await sleep(5);
		expect(waiting()).toBe(2);

		open();
		expect(await texts(await Promise.all(all))).toEqual([
			"answer 1",
			"answer 1",
			"answer 1",
			"answer 2",
		]);
		expect(asked()).toBe(2);
	});

	test("make it each when the one that was making it has nothing to keep, and do not wait a second time", async () => {
		const { send, asked, waiting, open } = gated({}, (n) =>
			text(`answer ${n}`, { status: n === 1 ? 500 : 200 }),
		);

		const all = [send("/a"), send("/a"), send("/a")];
		await sleep(5);
		expect(waiting()).toBe(1);

		open();
		await sleep(5);
		// The two that waited are both at it now.
		expect(waiting()).toBe(2);

		open();
		const responses = await Promise.all(all);
		expect(responses.map((response) => response.status)).toEqual([
			500, 200, 200,
		]);
		expect(asked()).toBe(3);
	});

	test("wait for a body that is a stream to be whole", async () => {
		const { send, asked, open } = gated(
			{},
			() =>
				new BartokResponse(
					(async function* () {
						yield bytes("slow ");
						await sleep(20);
						yield bytes("stream");
					})(),
				),
		);

		const first = send("/a");
		const second = send("/a");
		await sleep(5);
		open();

		let secondAnswered = false;
		void second.then(() => {
			secondAnswered = true;
		});

		const response = await first;
		await sleep(5);
		expect(secondAnswered).toBe(false);

		expect(await response.text()).toBe("slow stream");
		expect(await (await second).text()).toBe("slow stream");
		expect(asked()).toBe(1);
	});

	test("do not wait when `coalesce` is `false`", async () => {
		const { send, asked, waiting, open } = gated({ coalesce: false });

		const all = [send("/a"), send("/a")];
		await sleep(5);
		expect(waiting()).toBe(2);

		open();
		expect(await texts(await Promise.all(all))).toEqual([
			"answer 1",
			"answer 2",
		]);
		expect(asked()).toBe(2);
	});

	test("are not held by a route that declined, or that threw", async () => {
		const storage = memoryCacheStore();
		let asked = 0;
		const app = bartok()
			.use(cache({ storage, ttl: 60 }))
			.get("/a", async () => {
				await sleep(5);
				if (++asked === 1) return NO_MATCH;
				if (asked === 2) throw new Error("on purpose");
				return text(`answer ${asked}`);
			});
		const { send } = serving(app);

		const all = await Promise.all([send("/a"), send("/a"), send("/a")]);

		expect(all.map((response) => response.status).sort()).toEqual([
			200, 404, 500,
		]);
		expect(await (await send("/a")).text()).toBe("answer 3");
	});
});

describe("a store", () => {
	test("that fails does not fail a request: it is taken to have nothing, and both failures are reported", async () => {
		const failing: CacheStore = {
			getItem: () => Promise.reject(new Error("cannot read")),
			setItem: () => {
				throw new Error("cannot write");
			},
		};
		const { send, settled, reported, asked } = counting({ storage: failing });

		for (let i = 1; i <= 2; i++) {
			const response = await send("/a");
			expect(response.status).toBe(200);
			expect(await response.text()).toBe(`answer ${i}`);
			await settled();
		}

		expect(reported.map((error) => (error as Error).message)).toEqual([
			"cannot read",
			"cannot write",
			"cannot read",
			"cannot write",
		]);
		expect(asked()).toBe(2);
	});

	test("may be said for each request, as one that comes with it", async () => {
		const stores = { a: memoryCacheStore(), b: memoryCacheStore() };
		const storage = vi.fn(async (ctx: BaseContext) =>
			ctx.request.headers.get("x-tenant") === "b" ? stores.b : stores.a,
		);
		const { send, settled } = counting({ storage });
		const as = (tenant: string) =>
			send("/a", { headers: { "x-tenant": tenant } });

		await as("a");
		await settled();
		await as("b");
		await settled();

		expect(await (await as("a")).text()).toBe("answer 1");
		expect(await (await as("b")).text()).toBe("answer 2");
		expect([stores.a.count, stores.b.count]).toEqual([1, 1]);
	});

	test("that keeps strings gives back the same answers", async () => {
		const strings = new Map<string, string>();
		const storage = redisCacheStore({
			get: async (key) => strings.get(key) ?? null,
			setex: async (key, _seconds, value) => void strings.set(key, value),
			del: async (key) => void strings.delete(key),
		});
		const { send, settled, asked } = counting({ storage }, (n) =>
			n === 1
				? json({ héllo: "wörld" }, { headers: { "x-n": "1" } })
				: new BartokResponse(
						(async function* () {
							yield new Uint8Array([0, 255, 1]);
						})(),
					),
		);

		await send("/json");
		await (await send("/bytes")).arrayBuffer();
		await settled();
		expect([...strings.keys()]).toEqual(["cache:/json", "cache:/bytes"]);

		const first = await send("/json");
		expect(first.headers.get("x-n")).toBe("1");
		expect(await first.json()).toEqual({ héllo: "wörld" });
		expect(new Uint8Array(await (await send("/bytes")).arrayBuffer())).toEqual(
			new Uint8Array([0, 255, 1]),
		);
		expect(asked()).toBe(2);
	});

	test("that has something else under the key is taken to have nothing", async () => {
		const { send, settled, store } = counting();
		store.setItem(
			"/a",
			{ value: "a value of `computeCached`", expiry: Date.now() + 1000 },
			1000,
		);

		expect(await (await send("/a")).text()).toBe("answer 1");
		await settled();
		expect(await (await send("/a")).text()).toBe("answer 1");
	});

	test("that gives a body as a stream has it read by the one request, and told when it is not used", async () => {
		fakeDate();
		let cancelled = 0;
		const entry = (): CacheEntry<CachedResponse> => ({
			value: {
				status: 200,
				statusText: "",
				headers: [["content-type", "text/plain"]],
				body: new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(bytes("from a stream"));
						controller.close();
					},
					cancel() {
						cancelled++;
					},
				}),
			},
			expiry: 10_000 + Date.now(),
		});
		let kept: CacheEntry<CachedResponse> | undefined = entry();
		const storage: CacheStore<CacheEntry<CachedResponse>> = {
			getItem: () => kept,
			setItem: () => {
				kept = undefined;
			},
		};
		const { send, settled, asked } = counting({ storage, ttl: 10 });

		expect(await (await send("/a")).text()).toBe("from a stream");
		expect(asked()).toBe(0);

		// Too old to be given: it is told, and the route is asked.
		kept = entry();
		vi.advanceTimersByTime(20_000);
		expect(await (await send("/a")).text()).toBe("answer 1");
		await settled();
		expect(cancelled).toBe(1);
	});
});

describe("`onResponse`", () => {
	test("sees every response with whether it was kept, and what it does is for the one request", async () => {
		fakeDate();
		const seen: CacheInfo[] = [];
		const { send, settled, store } = counting({
			ttl: 10,
			swr: 60,
			onResponse(response, info, ctx) {
				seen.push(info);
				response.headers.set(
					"cache-status",
					`bartok; ${info.hit ? "hit" : "fwd=miss"}; path=${ctx.request.path}`,
				);
			},
		});

		const miss = await send("/a");
		expect(miss.headers.get("cache-status")).toBe("bartok; fwd=miss; path=/a");
		await settled();

		const hit = await send("/a");
		expect(hit.headers.get("cache-status")).toBe("bartok; hit; path=/a");

		vi.advanceTimersByTime(15_000);
		await send("/a", { method: "HEAD" });
		await send("/a");

		expect(seen).toEqual([
			{ hit: false, stale: false },
			{ hit: true, stale: false },
			{ hit: true, stale: true },
			// The one that has the new one made.
			{ hit: false, stale: false },
		]);

		const kept = store.getItem("/a") as CacheEntry<CachedResponse>;
		expect(kept.value.headers.map(([name]) => name)).not.toContain(
			"cache-status",
		);
	});

	test("may return another response, and may take its time", async () => {
		const { send, settled } = counting({
			async onResponse(response, { hit }) {
				await sleep(1);
				return new BartokResponse(
					`${hit ? "kept" : "made"}: ${String(response.body)}`,
				);
			},
		});

		expect(await (await send("/a")).text()).toBe("made: answer 1");
		await settled();
		expect(await (await send("/a")).text()).toBe("kept: answer 1");
	});
});

describe("where the cache is in the chain", () => {
	test("what is before it runs for every request, and what is after it does not run for an answer that was kept", async () => {
		const log: string[] = [];
		const app = bartok()
			.beforeHandler((ctx) => {
				log.push("guard");
				if (ctx.request.headers.get("authorization") !== "yes") {
					return text("No", { status: 401 });
				}
			})
			.afterSerialization((response) => {
				log.push("outer after");
				response.headers.set("x-outer", "each time");
			})
			.use(cache({ storage: memoryCacheStore(), ttl: 60 }))
			.derive("inner", () => {
				log.push("inner");
				return 1;
			})
			.afterHandler(() => {
				log.push("inner after");
			})
			.get("/a", () => {
				log.push("handler");
				return text("secret");
			});
		const { send, settled } = serving(app);
		const allowed = { headers: { authorization: "yes" } };

		await send("/a", allowed);
		await settled();
		expect(log.splice(0)).toEqual([
			"guard",
			"inner",
			"handler",
			"inner after",
			"outer after",
		]);

		const hit = await send("/a", allowed);
		expect(await hit.text()).toBe("secret");
		expect(hit.headers.get("x-outer")).toBe("each time");
		expect(log.splice(0)).toEqual(["guard", "outer after"]);

		// The guard answers before the cache is asked.
		const refused = await send("/a");
		expect(refused.status).toBe(401);
		expect(await refused.text()).toBe("No");
	});

	test("it adds no response to those of the routes after it, and may be given to one route", async () => {
		const storage = memoryCacheStore();
		const built = cache({ storage, ttl: 60 });
		expectTypeOf(built).toEqualTypeOf(chain<BaseContext>());

		let asked = 0;
		const app = bartok()
			.get("/kept", cache({ storage, ttl: 60 }), () => text(`kept ${++asked}`))
			.get("/made", () => text(`made ${++asked}`));
		const { send, settled } = serving(app);

		for (const path of ["/kept", "/made", "/kept", "/made"]) {
			await send(path);
			await settled();
		}

		expect(await (await send("/kept")).text()).toBe("kept 1");
		expect(await (await send("/made")).text()).toBe("made 4");
	});
});

describe("what the options ask of the context", () => {
	test("is said as the type parameter, and is there for the key and for the store", async () => {
		type Ctx = BaseContext & { tenant: string };
		const stores: Record<string, MemoryCacheStore> = {
			a: memoryCacheStore(),
			b: memoryCacheStore(),
		};
		const byTenant = cache<Ctx>({
			storage: (ctx) => stores[ctx.tenant]!,
			key: (ctx) => ctx.tenant + ":" + ctx.request.path,
			ttl: 60,
		});

		let asked = 0;
		const app = bartok()
			.derive("tenant", (ctx) => ctx.request.headers.get("x-tenant") ?? "a")
			.use(byTenant)
			.get("/a", (ctx) => text(`${ctx.tenant} ${++asked}`));
		const { send, settled } = serving(app);

		// @ts-expect-error The cache needs a tenant in the context.
		bartok().use(byTenant);

		for (const tenant of ["a", "b"]) {
			await send("/a", { headers: { "x-tenant": tenant } });
			await settled();
		}

		expect(
			await (await send("/a", { headers: { "x-tenant": "b" } })).text(),
		).toBe("b 2");
		expect(stores.a!.getItem("a:/a")).toBeDefined();
		expect(stores.b!.getItem("b:/a")).toBeDefined();
	});
});

describe("on a server of Node", () => {
	const servers: Server[] = [];

	afterAll(() => {
		for (const server of servers) {
			server.closeAllConnections();
			server.close();
		}
	});

	async function listening(
		answer: () => BartokResponse,
		options: Partial<CacheOptions> = {},
	) {
		const store = memoryCacheStore();
		const waits: Promise<unknown>[] = [];
		const app = bartok()
			.use(cache({ storage: store, ttl: 60, ...options }))
			.get("/a", answer);
		const server = createServer(
			createNodeListener(app.createHandler({ onUnhandledError: () => {} }), {
				waitUntil: (promise) => void waits.push(promise),
			}),
		);
		servers.push(server);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);

		return {
			store,
			origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
			async settled(): Promise<void> {
				while (waits.length) await waits.shift();
			},
		};
	}

	test("a stream is sent as it comes, kept, and sent whole with its length the next time", async () => {
		const { origin, store, settled } = await listening(
			() =>
				new BartokResponse(
					(async function* () {
						yield bytes("Hello, ");
						await sleep(10);
						yield bytes("Node");
					})(),
					{ headers: { "content-type": "text/plain" } },
				),
		);

		const first = await fetch(`${origin}/a`);
		expect(first.headers.get("transfer-encoding")).toBe("chunked");
		expect(await first.text()).toBe("Hello, Node");
		await settled();
		expect(store.count).toBe(1);

		const second = await fetch(`${origin}/a`);
		expect(second.headers.get("content-length")).toBe("11");
		expect(second.headers.get("age")).toMatch(/^[01]$/);
		expect(await second.text()).toBe("Hello, Node");

		const head = await fetch(`${origin}/a`, { method: "HEAD" });
		expect(head.headers.get("content-length")).toBe("11");
	});

	test("a 304 goes out without a body and without its length", async () => {
		const { origin, settled } = await listening(
			() =>
				new BartokResponse("Hello, Node", {
					headers: { "cache-control": "no-cache" },
				}),
		);

		const first = await fetch(`${origin}/a`);
		const tag = first.headers.get("etag")!;
		expect(tag).toBe(weakTag("Hello, Node"));
		await first.text();
		await settled();

		// `fetch` keeps no copies here, so the 304 is what it gives.
		const same = await fetch(`${origin}/a`, {
			headers: { "if-none-match": tag },
		});
		expect(same.status).toBe(304);
		expect(same.headers.get("etag")).toBe(tag);
		expect(same.headers.get("cache-control")).toBe("no-cache");
		expect(same.headers.get("content-length")).toBeNull();
		expect(same.headers.get("content-type")).toBeNull();
		expect(await same.text()).toBe("");
	});

	test("a stream whose client leaves is not kept, and its source is told", async () => {
		let told = false;
		const { origin, store, settled } = await listening(() => {
			const source = new Readable({ read() {} });
			source.push(bytes("the first chunk"));
			source.on("close", () => {
				told = true;
			});
			return new BartokResponse(source);
		});

		await new Promise<void>((resolve, reject) => {
			const leaving = nodeRequest(`${origin}/a`, (response) => {
				response.once("data", () => {
					leaving.destroy();
					resolve();
				});
			});
			leaving.on("error", reject);
			leaving.end();
		});

		await settled();
		expect(store.count).toBe(0);
		expect(told).toBe(true);
	});
});
