import { afterEach, describe, expect, test, vi } from "vitest";
import { kvCacheStore } from "./kv-store.ts";
import { memoryCacheStore } from "./memory-store.ts";
import { redisCacheStore } from "./redis-store.ts";
import {
	decodeCached,
	encodeCached,
	parseCached,
	stringifyCached,
} from "./serialization.ts";
import type { CachedResponse, CacheEntry } from "./store.ts";
import { webCacheStore, type WebCache } from "./web-cache-store.ts";

afterEach(() => {
	vi.useRealTimers();
});

// An entry of `cache()`, around a body.
const entryOf = (body: CachedResponse["body"]): CacheEntry<CachedResponse> => ({
	value: {
		status: 200,
		statusText: "",
		headers: [["content-type", "image/webp"]],
		body,
	},
	expiry: 1,
	delta: 2,
});

// No text: a byte that no UTF-8 has, among others.
const binary = new Uint8Array([0, 255, 254, 128]);
const same = (a: unknown, b: Uint8Array) =>
	a instanceof Uint8Array && Buffer.from(a).equals(b);

describe("an entry as bytes", () => {
	// What is before the part that is written as it is: a byte that no
	// JSON begins with, what the part is, and the JSON with its length.
	function framed(bytes: Uint8Array) {
		const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(2);
		return {
			mark: bytes[0],
			kind: bytes[1],
			json: JSON.parse(
				new TextDecoder().decode(bytes.subarray(6, 6 + length)),
			) as unknown,
			part: bytes.subarray(6 + length),
		};
	}

	test("a response is its JSON, and its body after it as it is", () => {
		const entry = entryOf(binary);
		const bytes = encodeCached(entry);

		expect(framed(bytes)).toEqual({
			mark: 1,
			kind: 0,
			json: { ...entry, value: { ...entry.value, body: null } },
			part: binary,
		});

		const back = decodeCached(bytes) as typeof entry;
		expect(back).toEqual(entry);
		expect(back.value.body).toBeInstanceOf(Uint8Array);
		// A part of what was read, and no copy.
		expect((back.value.body as Uint8Array).buffer).toBe(bytes.buffer);
		// What was given is as it was.
		expect(entry.value.body).toBe(binary);
	});

	test("a body that is a string is after the JSON as well, as UTF-8", () => {
		const entry = entryOf('\uFEFF<p class="a">héllo: 1</p>');
		const bytes = encodeCached(entry);

		expect(framed(bytes)).toMatchObject({
			mark: 1,
			kind: 2,
			part: new TextEncoder().encode(entry.value.body as string),
		});
		expect(decodeCached(bytes)).toEqual(entry);
	});

	test("a value that is bytes or a string is after the JSON, as what `serialize` returned is", () => {
		for (const [value, kind] of [
			[binary, 1],
			["a string: héllo", 3],
			["", 3],
			[new Uint8Array(), 1],
		] as const) {
			const entry = { value, expiry: 1, delta: 2 };
			const bytes = encodeCached(entry);

			expect(framed(bytes)).toMatchObject({
				mark: 1,
				kind,
				json: { value: null, expiry: 1, delta: 2 },
			});
			expect(decodeCached(bytes)).toEqual(entry);
		}
	});

	test("anything else is its JSON alone, which anything reads", () => {
		for (const entry of [
			{ value: { text: "héllo", list: [1, null, true] }, expiry: 1 },
			entryOf(null),
			{ value: ["a", "b"], expiry: 1 },
			{ value: 1, expiry: 1 },
			{ value: null, expiry: 1 },
			1,
			"text",
			null,
			[binary.length],
		]) {
			expect(new TextDecoder().decode(encodeCached(entry))).toBe(
				JSON.stringify(entry),
			);
			expect(decodeCached(encodeCached(entry))).toEqual(entry);
		}

		expect(decodeCached(encodeCached(undefined))).toBeNull();
	});

	test("bytes anywhere else in a value are not looked for, and are not kept as bytes", () => {
		const entry = { value: { raw: new Uint8Array([1, 2]) }, expiry: 1 };

		expect(decodeCached(encodeCached(entry))).toEqual({
			value: { raw: { 0: 1, 1: 2 } },
			expiry: 1,
		});
	});

	test("a `Buffer` of Node is bytes as well, and many bytes are no trouble", () => {
		const large = new Uint8Array(300_000).map((_, i) => (i * 7) % 256);
		const back = decodeCached(encodeCached(entryOf(large))) as CacheEntry<
			CachedResponse & { body: Uint8Array }
		>;
		expect(same(back.value.body, large)).toBe(true);

		const buffer = decodeCached(
			encodeCached({ value: Buffer.from([1, 2, 200]), expiry: 1 }),
		) as CacheEntry<Uint8Array>;
		expect(buffer.value).toEqual(new Uint8Array([1, 2, 200]));
		expect(Buffer.isBuffer(buffer.value)).toBe(false);
	});

	test("what is read may be a `Buffer`, and a part of something larger", () => {
		const entry = entryOf(binary);
		const within = Buffer.concat([
			Buffer.from([9, 9, 9]),
			encodeCached(entry),
		]).subarray(3);
		const back = decodeCached(within) as typeof entry;

		expect(back).toEqual(entry);
		expect(Buffer.isBuffer(back.value.body)).toBe(false);
	});

	test("what is no entry of either kind is refused", () => {
		expect(() => decodeCached(new Uint8Array())).toThrow(SyntaxError);
		expect(() => decodeCached(new Uint8Array([1, 0]))).toThrow(SyntaxError);
		expect(() => decodeCached(new Uint8Array([3, 4, 5]))).toThrow(SyntaxError);
	});
});

describe("an entry as a string", () => {
	const json = (entry: CacheEntry<unknown>, rest: unknown) =>
		JSON.stringify({ ...entry, value: rest });

	test("a response is its JSON, and its body after it: as text when it is text", () => {
		const text = new TextEncoder().encode('<p class="a">héllo: 1</p>');
		const entry = entryOf(text);
		const head = json(entry, { ...entry.value, body: null });

		const string = stringifyCached(entry);
		expect(string).toBe(
			`\u0002bt${head.length}:${head}<p class="a">héllo: 1</p>`,
		);

		const back = parseCached(string) as typeof entry;
		expect(back).toEqual(entry);
		expect(back.value.body).toBeInstanceOf(Uint8Array);
	});

	test("and in Base64 when it is not", () => {
		const entry = entryOf(binary);
		const head = json(entry, { ...entry.value, body: null });

		expect(stringifyCached(entry)).toBe(
			`\u0002b6${head.length}:${head}AP/+gA==`,
		);
		expect(parseCached(stringifyCached(entry))).toEqual(entry);
	});

	test("a body that is a string is after the JSON as it is", () => {
		const entry = entryOf('"quoted", and: 12:3 \\ héllo');
		const head = json(entry, { ...entry.value, body: null });

		expect(stringifyCached(entry)).toBe(
			`\u0002bs${head.length}:${head}"quoted", and: 12:3 \\ héllo`,
		);
		expect(parseCached(stringifyCached(entry))).toEqual(entry);
	});

	test("a value that is bytes or a string is after the JSON as well", () => {
		for (const [value, written] of [
			[binary, "6"],
			[new TextEncoder().encode("text"), "t"],
			["a string: héllo", "s"],
			["", "s"],
			[new Uint8Array(), "t"],
		] as const) {
			const entry = { value, expiry: 1, delta: 2 };
			const string = stringifyCached(entry);

			expect(string.slice(0, 3)).toBe("\u0002v" + written);
			expect(parseCached(string)).toEqual(entry);
		}
	});

	test("bytes that begin with a byte order mark come back with it", () => {
		const entry = entryOf(new Uint8Array([0xef, 0xbb, 0xbf, 104, 105]));

		expect(parseCached(stringifyCached(entry))).toEqual(entry);
		// And through a store of bytes that reads what a store of strings
		// wrote.
		expect(
			decodeCached(new TextEncoder().encode(stringifyCached(entry))),
		).toEqual(entry);
	});

	test("anything else is its JSON alone", () => {
		for (const entry of [
			{ value: { text: "héllo", list: [1, null, true] }, expiry: 1 },
			entryOf(null),
			{ value: ["a"], expiry: 1 },
			1,
			"text",
			null,
		]) {
			expect(stringifyCached(entry)).toBe(JSON.stringify(entry));
			expect(parseCached(stringifyCached(entry))).toEqual(entry);
		}

		expect(parseCached(stringifyCached(undefined))).toBeNull();
	});

	test("the UTF-8 of such a string is read as bytes are", () => {
		for (const entry of [entryOf(binary), entryOf("héllo"), entryOf(null)]) {
			expect(
				decodeCached(new TextEncoder().encode(stringifyCached(entry))),
			).toEqual(entry);
		}
	});

	test("without `Buffer`, as on a platform that has none", async () => {
		vi.stubGlobal("Buffer", undefined);
		vi.resetModules();
		try {
			const plain = await import("./serialization.ts");
			const large = new Uint8Array(100_000).map((_, i) => (i * 7) % 256);
			const string = plain.stringifyCached(entryOf(large));
			const back = plain.parseCached(string) as CacheEntry<CachedResponse>;

			vi.unstubAllGlobals();
			expect(string.slice(0, 3)).toBe("\u0002b6");
			expect(string.endsWith(Buffer.from(large).toString("base64"))).toBe(true);
			expect(same(back.value.body, large)).toBe(true);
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

// What a client of Redis is asked, by a store whose client only has the
// three methods.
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

// A client that reads bytes, in the way of ioredis (`getBuffer`) or in
// the way of node-redis (`withTypeMapping`). As the libraries, it keeps
// bytes only when they are a `Buffer`, and reads what it kept as a string
// when it is asked for a string.
function fakeBinaryRedis(library: "ioredis" | "redis") {
	const kept = new Map<string, { value: Buffer; seconds: number }>();
	const mappings: unknown[] = [];
	const set = async (key: string, seconds: number, value: unknown) => {
		if (typeof value !== "string" && !Buffer.isBuffer(value)) {
			throw new TypeError("Neither a string nor a `Buffer`");
		}
		kept.set(key, { value: Buffer.from(value as string), seconds });
	};
	const bytes = async (key: string) => kept.get(key)?.value ?? null;
	const text = async (key: string) =>
		kept.get(key)?.value.toString("utf8") ?? null;
	const del = async (key: string) => void kept.delete(key);

	return {
		kept,
		mappings,
		client: (library === "ioredis"
			? { get: text, getBuffer: bytes, setex: set, del }
			: {
					get: text,
					setEx: set,
					del,
					withTypeMapping(mapping: unknown) {
						mappings.push(mapping);
						return { get: bytes };
					},
				}) as unknown as Parameters<typeof redisCacheStore>[0],
	};
}

describe("the store in Redis", () => {
	const response = () => entryOf(binary);

	test.each(["ioredis", "redis"] as const)(
		"keeps a value as bytes under a prefix, for whole seconds, with a client that reads bytes (%s)",
		async (library) => {
			const { kept, mappings, client } = fakeBinaryRedis(library);
			const store = redisCacheStore(client);
			const entry = response();

			await store.setItem("a", entry, 1500);
			await store.setItem("b", entry, 1);

			expect(kept.get("cache:a")!.seconds).toBe(2);
			expect(kept.get("cache:b")!.seconds).toBe(1);
			expect(new Uint8Array(kept.get("cache:a")!.value)).toEqual(
				encodeCached(entry),
			);
			// The body is there as it is, at the end.
			expect([...kept.get("cache:a")!.value.subarray(-4)]).toEqual([
				0, 255, 254, 128,
			]);

			const back = (await store.getItem("a")) as typeof entry;
			expect(back).toEqual(entry);
			expect(Buffer.isBuffer(back.value.body)).toBe(false);
			expect(await store.getItem("none")).toBeUndefined();

			await store.removeItem!("a");
			expect(await store.getItem("a")).toBeUndefined();
			expect([...kept.keys()]).toEqual(["cache:b"]);

			// node-redis is told once that a bulk string is a `Buffer`.
			expect(mappings).toEqual(library === "redis" ? [{ 36: Buffer }] : []);
		},
	);

	test("a value without bytes is JSON in the database, with either kind of client", async () => {
		const binary = fakeBinaryRedis("ioredis");
		const strings = fakeRedis("setex");
		const value = { value: { n: 1, text: "héllo" }, expiry: 1 };

		await redisCacheStore(binary.client).setItem("a", value, 1000);
		await redisCacheStore(strings.client).setItem("a", value, 1000);

		expect(binary.kept.get("cache:a")!.value.toString()).toBe(
			JSON.stringify(value),
		);
		expect(strings.kept.get("cache:a")!.value).toBe(JSON.stringify(value));
	});

	test("a client that reads bytes reads what a client that reads strings wrote", async () => {
		const { kept, client } = fakeBinaryRedis("ioredis");
		const entry = response();
		kept.set("cache:a", {
			value: Buffer.from(stringifyCached(entry)),
			seconds: 60,
		});

		expect(await redisCacheStore(client).getItem("a")).toEqual(entry);
	});

	test.each(["setex", "setEx"] as const)(
		"keeps a value as a string with a client that has the three methods alone (%s)",
		async (spelling) => {
			const { kept, client } = fakeRedis(spelling);
			const store = redisCacheStore(client);
			const value = response();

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

	test("a client that reads strings says so about a value with bytes that the other kind wrote", async () => {
		const binary = fakeBinaryRedis("ioredis");
		await redisCacheStore(binary.client).setItem("a", response(), 1000);
		await redisCacheStore(binary.client).setItem("plain", { n: 1 }, 1000);

		// The same database, through a client that has no `getBuffer`.
		const { get, setex, del } = binary.client as unknown as Record<
			string,
			(...args: never[]) => Promise<never>
		>;
		const store = redisCacheStore({ get, setex, del } as never);

		await expect(store.getItem("a")).rejects.toThrow(
			/"cache:a" was written as bytes/,
		);
		// A value without bytes is the same for both.
		expect(await store.getItem("plain")).toEqual({ n: 1 });
	});

	test("two stores on one client with two prefixes are two caches", async () => {
		const { kept, client } = fakeRedis("setex");
		const pages = redisCacheStore(client, { prefix: "pages:" });
		const values = redisCacheStore(client, { prefix: "" });

		await pages.setItem("/a", 1, 1000);
		await values.setItem("/a", 2, 1000);

		expect(kept.get("pages:/a")!.value).toBe("1");
		expect(kept.get("/a")!.value).toBe("2");
		expect(await pages.getItem("/a")).toBe(1);
		expect(await values.getItem("/a")).toBe(2);
	});
});

describe("the store in a key-value store", () => {
	// A namespace that keeps bytes, as Workers KV does.
	function fakeKv() {
		const kept = new Map<string, { value: Uint8Array; ttl: number }>();

		return {
			kept,
			namespace: {
				async get(key: string, type: "arrayBuffer") {
					expect(type).toBe("arrayBuffer");
					const value = kept.get(key)?.value;
					// A buffer of its own, as the platform gives.
					return value ? (value.slice().buffer as ArrayBuffer) : null;
				},
				put: async (
					key: string,
					value: Uint8Array,
					options: { expirationTtl: number },
				) => void kept.set(key, { value, ttl: options.expirationTtl }),
				delete: async (key: string) => void kept.delete(key),
			},
		};
	}

	test("keeps a value as bytes under a prefix, for a minute at least", async () => {
		const { kept, namespace } = fakeKv();
		const store = kvCacheStore(namespace);
		const entry: CacheEntry<CachedResponse> = {
			value: {
				status: 200,
				statusText: "",
				headers: [["content-type", "image/webp"]],
				body: new Uint8Array([0, 255, 254, 128]),
			},
			expiry: 1,
		};

		await store.setItem("a", { n: 1 }, 5000);
		await store.setItem("b", entry, 90_500);

		expect(kept.get("cache:a")!.ttl).toBe(60);
		expect(new TextDecoder().decode(kept.get("cache:a")!.value)).toBe(
			'{"n":1}',
		);
		expect(kept.get("cache:b")!.ttl).toBe(91);
		expect(kept.get("cache:b")!.value).toEqual(encodeCached(entry));
		expect(await store.getItem("a")).toEqual({ n: 1 });
		expect(await store.getItem("b")).toEqual(entry);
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
