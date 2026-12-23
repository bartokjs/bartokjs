import { afterEach, describe, expect, test, vi } from "vitest";
import { kvCacheStore } from "./kv-store.ts";
import { memoryCacheStore } from "./memory-store.ts";
import { redisCacheStore } from "./redis-store.ts";
import { parseCached, stringifyCached } from "./serialization.ts";
import type { CachedResponse, CacheEntry } from "./store.ts";
import { webCacheStore, type WebCache } from "./web-cache-store.ts";

afterEach(() => {
	vi.useRealTimers();
});

describe("a value as a string", () => {
	test("is JSON, in which bytes are kept", () => {
		const value = {
			text: "héllo",
			list: [1, null, true],
			nested: { bytes: new Uint8Array([104, 105]) },
			binary: new Uint8Array([0, 255, 254, 128]),
			empty: new Uint8Array(),
		};

		const text = stringifyCached(value);
		const back = parseCached(text) as typeof value;

		expect(back).toEqual(value);
		expect(back.nested.bytes).toBeInstanceOf(Uint8Array);
		expect(back.binary).toBeInstanceOf(Uint8Array);
		// What is text is written as text, and the rest in Base64.
		expect(JSON.parse(text)).toMatchObject({
			nested: { bytes: { "$bartok:utf8": "hi" } },
			binary: { "$bartok:base64": "AP/+gA==" },
		});
	});

	test("bytes that begin with a byte order mark come back with it", () => {
		const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 104, 105]);

		expect(parseCached(stringifyCached(bytes))).toEqual(bytes);
	});

	test("a `Buffer` of Node is bytes as well, and many bytes are no trouble", () => {
		const large = new Uint8Array(300_000).map((_, i) => (i * 7) % 256);

		expect(parseCached(stringifyCached(Buffer.from([1, 2, 200])))).toEqual(
			new Uint8Array([1, 2, 200]),
		);
		expect(parseCached(stringifyCached(large))).toEqual(large);
	});

	test("without `Buffer`, as on a platform that has none", async () => {
		vi.stubGlobal("Buffer", undefined);
		vi.resetModules();
		try {
			const plain = await import("./serialization.ts");
			const large = new Uint8Array(100_000).map((_, i) => (i * 7) % 256);
			const text = plain.stringifyCached({ large });

			expect(JSON.parse(text).large["$bartok:base64"]).toBe(
				btoa(String.fromCharCode(...large.subarray(0, 3))).slice(0, 4) +
					JSON.parse(text).large["$bartok:base64"].slice(4),
			);
			expect(plain.parseCached(text)).toEqual({ large });
		} finally {
			vi.unstubAllGlobals();
			vi.resetModules();
		}
	});
});

describe("the store in memory", () => {
	test("keeps a value for as long as it is told, and is the same value", () => {
		vi.useFakeTimers();
		const store = memoryCacheStore();
		const value = { n: 1 };

		store.setItem("a", value, 1000);
		expect(store.getItem("a")).toBe(value);
		expect(store.getItem("b")).toBeUndefined();

		vi.advanceTimersByTime(1000);
		expect(store.getItem("a")).toBeUndefined();
		expect(store.count).toBe(0);
	});

	test("keeps no more values than it may: the one that was asked for longest ago goes", () => {
		const store = memoryCacheStore({ maxEntries: 3 });

		store.setItem("a", 1, 1000);
		store.setItem("b", 2, 1000);
		store.setItem("c", 3, 1000);
		store.getItem("a");
		store.setItem("d", 4, 1000);

		expect(store.getItem("b")).toBeUndefined();
		expect([
			store.getItem("a"),
			store.getItem("c"),
			store.getItem("d"),
		]).toEqual([1, 3, 4]);
		expect(store.count).toBe(3);
	});

	test("keeps no more than a size: of strings and bytes, wherever they are in a value", () => {
		const store = memoryCacheStore({ maxSize: 1200 });
		const entry = (size: number): CacheEntry<CachedResponse> => ({
			value: {
				status: 200,
				statusText: "",
				headers: [],
				body: new Uint8Array(size),
			},
			expiry: 0,
		});

		store.setItem("a", entry(400), 1000);
		store.setItem("b", entry(400), 1000);
		expect(store.count).toBe(2);
		expect(store.size).toBeGreaterThan(800);
		expect(store.size).toBeLessThan(1200);

		store.setItem("c", entry(400), 1000);
		expect(store.getItem("a")).toBeUndefined();
		expect(store.count).toBe(2);

		// One that is too large by itself is not kept, and takes the place
		// of nothing but what was under its key.
		store.setItem("b", entry(2000), 1000);
		expect(store.getItem("b")).toBeUndefined();
		expect(store.getItem("c")).toBeDefined();

		// A value again under its key counts once.
		store.setItem("c", "x".repeat(100), 1000);
		expect(store.size).toBe(100);
	});

	test("forgets one value, and all of them", () => {
		const store = memoryCacheStore({ sizeOf: () => 10 });

		store.setItem("a", 1, 1000);
		store.setItem("b", 2, 1000);
		expect(store.size).toBe(20);

		store.removeItem("a");
		store.removeItem("nothing");
		expect(store.getItem("a")).toBeUndefined();
		expect(store.size).toBe(10);

		store.clear();
		expect(store.count).toBe(0);
		expect(store.size).toBe(0);
	});

	test("a time that is none keeps nothing", () => {
		const store = memoryCacheStore();

		store.setItem("a", 1, 1000);
		store.setItem("a", 2, 0);
		store.setItem("b", 2, NaN);

		expect(store.count).toBe(0);
	});
});

// What a client of Redis is asked.
function fakeRedis(spelling: "setex" | "setEx") {
	const kept = new Map<string, { value: string; seconds: number }>();
	const set = async (key: string, seconds: number, value: string) => {
		kept.set(key, { value, seconds });
	};

	return {
		kept,
		client: {
			get: async (key: string) => kept.get(key)?.value ?? null,
			del: async (key: string) => void kept.delete(key),
			...(spelling === "setex" ? { setex: set } : { setEx: set }),
		} as Parameters<typeof redisCacheStore>[0],
	};
}

describe("the store in Redis", () => {
	test.each(["setex", "setEx"] as const)(
		"keeps a value as a string under a prefix, for whole seconds (%s)",
		async (spelling) => {
			const { kept, client } = fakeRedis(spelling);
			const store = redisCacheStore(client);
			const value = { n: 1, bytes: new Uint8Array([1, 2]) };

			await store.setItem("a", value, 1500);
			await store.setItem("b", value, 1);

			expect(kept.get("cache:a")).toEqual({
				value: stringifyCached(value),
				seconds: 2,
			});
			expect(kept.get("cache:b")!.seconds).toBe(1);
			expect(await store.getItem("a")).toEqual(value);
			expect(await store.getItem("none")).toBeUndefined();

			await store.removeItem!("a");
			expect(await store.getItem("a")).toBeUndefined();
			expect([...kept.keys()]).toEqual(["cache:b"]);
		},
	);

	test("two stores on one client with two prefixes are two caches, and the string is the store's to write", async () => {
		const { kept, client } = fakeRedis("setex");
		const pages = redisCacheStore(client, { prefix: "pages:" });
		const values = redisCacheStore(client, {
			prefix: "",
			serialization: {
				stringify: (value) => "<" + JSON.stringify(value) + ">",
				parse: (text) => JSON.parse(text.slice(1, -1)) as unknown,
			},
		});

		await pages.setItem("/a", 1, 1000);
		await values.setItem("/a", 2, 1000);

		expect(kept.get("pages:/a")!.value).toBe("1");
		expect(kept.get("/a")!.value).toBe("<2>");
		expect(await pages.getItem("/a")).toBe(1);
		expect(await values.getItem("/a")).toBe(2);
	});
});

describe("the store in a key-value store", () => {
	function fakeKv() {
		const kept = new Map<string, { value: string; ttl: number }>();

		return {
			kept,
			namespace: {
				get: async (key: string) => kept.get(key)?.value ?? null,
				put: async (
					key: string,
					value: string,
					options: { expirationTtl: number },
				) => void kept.set(key, { value, ttl: options.expirationTtl }),
				delete: async (key: string) => void kept.delete(key),
			},
		};
	}

	test("keeps a value as a string under a prefix, for a minute at least", async () => {
		const { kept, namespace } = fakeKv();
		const store = kvCacheStore(namespace);

		await store.setItem("a", { n: 1 }, 5000);
		await store.setItem("b", { n: 2 }, 90_500);

		expect(kept.get("cache:a")).toEqual({ value: '{"n":1}', ttl: 60 });
		expect(kept.get("cache:b")!.ttl).toBe(91);
		expect(await store.getItem("a")).toEqual({ n: 1 });
		expect(await store.getItem("none")).toBeUndefined();

		await store.removeItem!("a");
		expect(await store.getItem("a")).toBeUndefined();
	});

	test("a key that is too long for it is not kept, and not asked for", async () => {
		const { kept, namespace } = fakeKv();
		const get = vi.spyOn(namespace, "get");
		const store = kvCacheStore(namespace, { prefix: "p:" });

		for (const key of ["a".repeat(511), "é".repeat(256), "€".repeat(171)]) {
			await store.setItem(key, 1, 1000);
			expect(await store.getItem(key)).toBeUndefined();
			await store.removeItem!(key);
		}

		expect(kept.size).toBe(0);
		expect(get).not.toHaveBeenCalled();

		// The longest that fit: 512 bytes with the prefix.
		for (const key of ["a".repeat(510), "é".repeat(255), "€".repeat(170)]) {
			await store.setItem(key, 1, 1000);
			expect(await store.getItem(key)).toBe(1);
		}
	});
});

// A cache of the Web Cache API in memory, which keeps what it is given as
// it is given it: a platform's own is asked in the runtimes.
function fakeWebCache() {
	const kept = new Map<string, Response>();
	const cache: WebCache = {
		match: async (url) => kept.get(url)?.clone(),
		put: async (url, response) => void kept.set(url, response),
		delete: async (url) => kept.delete(url),
	};

	return { kept, cache };
}

const page = (
	body: CachedResponse["body"],
	more: Partial<CachedResponse> = {},
): CacheEntry<CachedResponse> => ({
	value: {
		status: 200,
		statusText: "",
		headers: [
			["cache-control", "private, max-age=0"],
			["content-type", "text/html"],
			["etag", '"abc"'],
			["vary", "accept-language"],
		],
		body,
		...more,
	},
	expiry: Date.now() + 60_000,
	delta: 12,
});

async function read(body: CachedResponse["body"]): Promise<string> {
	return new Response(body as ReadableStream).text();
}

describe("the store in a cache of the Web Cache API", () => {
	test("keeps a response as the platform keeps one, with what it was and said beside it", async () => {
		const { kept, cache } = fakeWebCache();
		const store = webCacheStore({ cache });
		const entry = page("<p>Hello</p>");

		await store.setItem("/a?b=c d", entry, 90_500);

		const [[url, response]] = [...kept] as [[string, Response]];
		expect(url).toBe("https://cache.bartok.invalid/%2Fa%3Fb%3Dc%20d");
		expect(response.status).toBe(200);
		// What the platform reads is what the store says to it, and nothing
		// that the response said to a browser.
		expect(response.headers.get("cache-control")).toBe("public, max-age=91");
		expect(response.headers.get("vary")).toBeNull();
		expect(response.headers.get("etag")).toBeNull();

		const back = (await store.getItem("/a?b=c d"))!;
		expect(back.expiry).toBe(entry.expiry);
		expect(back.delta).toBe(12);
		expect(back.value).toMatchObject({
			status: 200,
			statusText: "",
			headers: entry.value.headers,
		});
		// A stream, for the one request that asked.
		expect(back.value.body).toBeInstanceOf(ReadableStream);
		expect(await read(back.value.body)).toBe("<p>Hello</p>");

		expect(await store.getItem("/other")).toBeUndefined();
	});

	test("keeps any status, a status text, bytes and no body", async () => {
		const { cache } = fakeWebCache();
		const store = webCacheStore({ cache });

		await store.setItem(
			"gone",
			page(null, { status: 404, statusText: "Nicht da ☹", headers: [] }),
			1000,
		);
		await store.setItem("bytes", page(new Uint8Array([104, 105])), 1000);

		const gone = (await store.getItem("gone"))!;
		expect(gone.value).toEqual({
			status: 404,
			statusText: "Nicht da ☹",
			headers: [],
			body: null,
		});
		expect(await read((await store.getItem("bytes"))!.value.body)).toBe("hi");
	});

	test("a response that the platform should have dropped is dropped when it is asked for", async () => {
		vi.useFakeTimers();
		const { kept, cache } = fakeWebCache();
		const store = webCacheStore({ cache });

		await store.setItem("a", page("x"), 5000);
		vi.advanceTimersByTime(4999);
		expect(await store.getItem("a")).toBeDefined();

		vi.advanceTimersByTime(1);
		expect(await store.getItem("a")).toBeUndefined();
		expect(kept.size).toBe(0);
	});

	test("what is in the cache and is not the store's is left alone", async () => {
		const { kept, cache } = fakeWebCache();
		const store = webCacheStore({ cache });
		kept.set("https://cache.bartok.invalid/a", new Response("another's"));

		expect(await store.getItem("a")).toBeUndefined();
		expect(kept.size).toBe(1);
	});

	test("forgets a response, has a prefix, and refuses a body that is a stream", async () => {
		const { kept, cache } = fakeWebCache();
		const store = webCacheStore({ cache, prefix: "pages:" });

		await store.setItem("/a", page("x"), 1000);
		expect([...kept.keys()]).toEqual([
			"https://cache.bartok.invalid/pages%3A%2Fa",
		]);

		await store.removeItem!("/a");
		expect(kept.size).toBe(0);

		await expect(
			store.setItem("/a", page(new Response("x").body), 1000),
		).rejects.toThrow(/stream/);
	});

	test("opens the cache of the platform when it is first needed: Cloudflare's own, or one by name", async () => {
		const byName = fakeWebCache();
		const own = fakeWebCache();
		const open = vi.fn(async () => byName.cache);

		try {
			// Without `caches`, as on Node and Bun.
			vi.stubGlobal("caches", undefined);
			const nowhere = webCacheStore();
			await expect(nowhere.getItem("a")).rejects.toThrow(
				/requires the Web Cache API/,
			);

			vi.stubGlobal("caches", { open });
			const named = webCacheStore();
			expect(open).not.toHaveBeenCalled();
			await named.setItem("a", page("x"), 1000);
			await named.getItem("a");
			expect(open.mock.calls).toEqual([["bartok"]]);
			expect(byName.kept.size).toBe(1);

			vi.stubGlobal("caches", { open, default: own.cache });
			await webCacheStore().setItem("a", page("x"), 1000);
			expect(own.kept.size).toBe(1);
			await webCacheStore({ name: "pages" }).setItem("b", page("x"), 1000);
			expect(open.mock.calls.at(-1)).toEqual(["pages"]);

			// One that could not be opened is asked for again.
			open.mockRejectedValueOnce(new Error("not now"));
			const later = webCacheStore({ name: "later" });
			await expect(later.getItem("a")).rejects.toThrow("not now");
			expect(await later.getItem("nothing")).toBeUndefined();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
