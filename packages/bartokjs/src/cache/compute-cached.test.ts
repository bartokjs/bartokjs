import * as v8 from "node:v8";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	test,
	vi,
} from "vitest";
import { computeCached, type ComputeCachedOptions } from "./compute-cached.ts";
import { memoryCacheStore, type MemoryCacheStore } from "./memory-store.ts";
import { redisCacheStore } from "./redis-store.ts";
import type { CachedResponse, CacheEntry, CacheStore } from "./store.ts";

// A context that keeps what it is given to wait for, and what is reported.
function makeCtx() {
	const promises: Promise<unknown>[] = [];
	const reported: unknown[] = [];

	return {
		promises,
		reported,
		request: {
			waitUntil(promise: Promise<unknown>) {
				promises.push(promise);
			},
			reportError(error: unknown) {
				reported.push(error);
			},
		},
	};
}

let storage: MemoryCacheStore;

beforeEach(() => {
	storage = memoryCacheStore();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function cached<T>(
	compute: () => T | Promise<T>,
	options: Partial<ComputeCachedOptions<T>> = {},
): Promise<T> {
	return computeCached({
		ctx: null,
		storage,
		key: "k",
		compute,
		ttl: 10,
		...options,
	});
}

describe("computeCached", () => {
	test("makes the value when the store has none, and gives what the store has when it does", async () => {
		const compute = vi.fn().mockResolvedValue("hello");

		expect(await cached(compute)).toBe("hello");
		expect(await cached(compute)).toBe("hello");
		expect(compute).toHaveBeenCalledOnce();

		expect(await cached(compute, { key: "other" })).toBe("hello");
		expect(compute).toHaveBeenCalledTimes(2);
	});

	test("makes it again when it is no longer fresh", async () => {
		vi.useFakeTimers();
		const compute = vi
			.fn()
			.mockResolvedValueOnce("first")
			.mockResolvedValueOnce("second");

		await cached(compute, { ttl: 1 });
		vi.advanceTimersByTime(999);
		expect(await cached(compute, { ttl: 1 })).toBe("first");

		vi.advanceTimersByTime(2);
		expect(await cached(compute, { ttl: 1 })).toBe("second");
		expect(compute).toHaveBeenCalledTimes(2);
	});

	test("what it is kept for is in seconds, and the store is told in milliseconds", async () => {
		const setItem = vi.spyOn(storage, "setItem");

		await cached(() => "v", { ttl: 2, swr: 5 });

		expect(setItem).toHaveBeenCalledWith(
			"k",
			{ value: "v", expiry: expect.any(Number), delta: expect.any(Number) },
			7000,
		);
	});

	test("what `compute` throws is thrown, and nothing is kept", async () => {
		await expect(
			cached(() => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");

		expect(storage.count).toBe(0);
	});

	test("a time that is none is refused", async () => {
		for (const options of [
			{ ttl: 0 },
			{ ttl: -1 },
			{ ttl: NaN },
			{ ttl: 1, swr: -1 },
		]) {
			await expect(cached(() => 1, options)).rejects.toThrow(TypeError);
		}
	});

	test("a value goes through a store that keeps strings as it is", async () => {
		const strings = new Map<string, string>();
		const redis = redisCacheStore({
			get: async (key) => strings.get(key) ?? null,
			setex: async (key, _seconds, value) => void strings.set(key, value),
			del: async (key) => void strings.delete(key),
		});
		const compute = vi.fn(() => ({ name: "Ada", tags: ["a", "b"] }));

		const first = await cached(compute, { storage: redis });
		const second = await cached(compute, { storage: redis });

		expect(second).toEqual(first);
		expect(second).not.toBe(first);
		expect(compute).toHaveBeenCalledOnce();
		expect([...strings.keys()]).toEqual(["cache:k"]);
	});
});

describe("a value that is no longer fresh", () => {
	test("is given within `swr`, while a new one is made behind it", async () => {
		vi.useFakeTimers();
		const ctx = makeCtx();
		const compute = vi
			.fn()
			.mockResolvedValueOnce("first")
			.mockResolvedValueOnce("second");
		const options = { ctx, ttl: 1, swr: 5 };

		await cached(compute, options);
		vi.advanceTimersByTime(1500);

		expect(await cached(compute, options)).toBe("first");
		expect(ctx.promises).toHaveLength(1);

		await ctx.promises[0];
		expect(compute).toHaveBeenCalledTimes(2);
		expect(await cached(compute, options)).toBe("second");
	});

	test("is not given after `swr`: the call waits for the new one", async () => {
		vi.useFakeTimers();
		const compute = vi
			.fn()
			.mockResolvedValueOnce("first")
			.mockResolvedValueOnce("second");
		const options = { ttl: 1, swr: 2 };

		await cached(compute, options);
		vi.advanceTimersByTime(4000);

		expect(await cached(compute, options)).toBe("second");
	});

	test("without a context, what goes wrong behind the value is printed and fails nothing", async () => {
		vi.useFakeTimers();
		const printed = vi.spyOn(console, "error").mockImplementation(() => {});
		const compute = vi
			.fn()
			.mockResolvedValueOnce("first")
			.mockRejectedValueOnce(new Error("boom"));
		const options = { ttl: 1, swr: 5 };

		await cached(compute, options);
		vi.advanceTimersByTime(1500);

		expect(await cached(compute, options)).toBe("first");
		await vi.advanceTimersByTimeAsync(0);
		expect(printed).toHaveBeenCalledOnce();
	});
});

describe("calls at the same time", () => {
	test("share one `compute` when they are given a map", async () => {
		let resolve!: (value: string) => void;
		const compute = vi.fn().mockReturnValue(
			new Promise<string>((r) => {
				resolve = r;
			}),
		);
		const inflightMap = new Map<string, Promise<unknown>>();

		const first = cached(compute, { inflightMap });
		const second = cached(compute, { inflightMap });
		const other = cached(() => "other", { inflightMap, key: "other" });
		await Promise.resolve();
		resolve("hello");

		expect(await Promise.all([first, second, other])).toEqual([
			"hello",
			"hello",
			"other",
		]);
		expect(compute).toHaveBeenCalledOnce();
		expect(inflightMap.size).toBe(0);
	});

	test("the map is emptied when the value could not be made", async () => {
		const inflightMap = new Map<string, Promise<unknown>>();

		await expect(
			cached(() => Promise.reject(new Error("boom")), { inflightMap }),
		).rejects.toThrow("boom");

		expect(inflightMap.size).toBe(0);
	});
});

describe("a value that is made again early (`xfetchBeta`)", () => {
	// A value that took 100 ms to make, 100 ms before it stops being fresh.
	async function nearTheEnd(ctx: ReturnType<typeof makeCtx>) {
		vi.useFakeTimers();
		const compute = vi
			.fn()
			.mockImplementationOnce(() => {
				vi.advanceTimersByTime(100);
				return "first";
			})
			.mockResolvedValueOnce("second");
		const options = { ctx, ttl: 10, xfetchBeta: 1 };

		await cached(compute, options);
		vi.advanceTimersByTime(9900);

		return { compute, options };
	}

	test("is given as it is by the call that draws the lot, and made behind it", async () => {
		const ctx = makeCtx();
		const { compute, options } = await nearTheEnd(ctx);
		vi.spyOn(Math, "random").mockReturnValue(1e-10);

		expect(await cached(compute, options)).toBe("first");
		expect(ctx.promises).toHaveLength(1);

		await ctx.promises[0];
		expect(compute).toHaveBeenCalledTimes(2);
	});

	test("is left alone by a call that does not draw it", async () => {
		const ctx = makeCtx();
		const { compute, options } = await nearTheEnd(ctx);
		vi.spyOn(Math, "random").mockReturnValue(0.99);

		expect(await cached(compute, options)).toBe("first");
		expect(ctx.promises).toHaveLength(0);
	});

	test("a draw of zero is one that draws it", async () => {
		const ctx = makeCtx();
		const { compute, options } = await nearTheEnd(ctx);
		vi.spyOn(Math, "random").mockReturnValue(0);

		expect(await cached(compute, options)).toBe("first");
		expect(ctx.promises).toHaveLength(1);
	});

	test("the store is told to keep it for longer, by what it took to make", async () => {
		const ctx = makeCtx();
		const setItem = vi.spyOn(storage, "setItem");
		await nearTheEnd(ctx);

		expect(setItem).toHaveBeenCalledWith("k", expect.anything(), 10_500);
	});
});

describe("a store that fails", () => {
	test("on a read is taken to have nothing, and on a write is left without the value: both are reported", async () => {
		const ctx = makeCtx();
		const failing = {
			getItem: () => Promise.reject(new Error("cannot read")),
			setItem: () => {
				throw new Error("cannot write");
			},
		};

		expect(await cached(() => "made", { ctx, storage: failing })).toBe("made");
		expect(ctx.reported.map((error) => (error as Error).message)).toEqual([
			"cannot read",
			"cannot write",
		]);
	});

	test("is printed about when there is no context", async () => {
		const printed = vi.spyOn(console, "error").mockImplementation(() => {});
		const failing = {
			getItem: () => undefined,
			setItem: () => Promise.reject(new Error("cannot write")),
		};

		expect(await cached(() => "made", { storage: failing })).toBe("made");
		expect(printed).toHaveBeenCalledOnce();
	});

	test("what is under the key and is no entry is taken for nothing", async () => {
		await storage.setItem("k", "something else's", 1000);

		expect(await cached(() => "made")).toBe("made");
	});
});

// A store in a database, through a client that reads strings or one that
// reads bytes, as ioredis does.
function database(reads: "strings" | "bytes") {
	const kept = new Map<string, Buffer>();
	const client = {
		get: async (key: string) => kept.get(key)?.toString("utf8") ?? null,
		setex: async (key: string, _seconds: number, value: string) =>
			void kept.set(key, Buffer.from(value)),
		del: async (key: string) => void kept.delete(key),
		...(reads === "bytes"
			? { getBuffer: async (key: string) => kept.get(key) ?? null }
			: {}),
	};

	return { kept, storage: redisCacheStore(client) };
}

describe("a value that is serialized (`serialization`)", () => {
	const copy = { serialize: structuredClone, deserialize: structuredClone };

	test("is copied on its way into a store in memory and out of it", async () => {
		const made = { tags: ["a"], at: new Date(0) };
		const options = {
			ctx: null,
			storage,
			key: "k",
			compute: () => made,
			ttl: 10,
			serialization: copy,
		};

		// The call that made it has the value itself, and the store a copy.
		const first = await computeCached(options);
		expect(first).toBe(made);
		first.tags.push("changed by the first caller");

		const second = await computeCached(options);
		expect(second).toEqual({ tags: ["a"], at: new Date(0) });
		second.tags.push("changed by the second");

		const third = await computeCached(options);
		expect(third).toEqual({ tags: ["a"], at: new Date(0) });
		expect(third).not.toBe(second);
	});

	test("without it, a store in memory gives everyone the same value", async () => {
		const first = await cached(() => ({ tags: ["a"] }));
		first.tags.push("b");

		expect(await cached(() => ({ tags: ["a"] }))).toBe(first);
	});

	test.each(["strings", "bytes"] as const)(
		"with `node:v8`, a database keeps what JSON does not (a client that reads %s)",
		async (reads) => {
			const { kept, storage } = database(reads);
			const compute = vi.fn(() => ({
				at: new Date(0),
				ids: new Set([1, 2]),
				big: 1n,
				none: undefined,
				raw: new Uint8Array([0, 255]),
			}));
			const options = {
				ctx: null,
				storage,
				key: "k",
				compute,
				ttl: 10,
				serialization: v8,
			};

			const first = await computeCached(options);
			const second = await computeCached(options);

			expect(second).toEqual(first);
			expect(second).not.toBe(first);
			expect(second.at).toBeInstanceOf(Date);
			expect(second.ids.has(2)).toBe(true);
			expect("none" in second).toBe(true);
			expect(compute).toHaveBeenCalledOnce();

			// With a client that reads bytes, what `serialize()` returned
			// is in the database as it is, at the end.
			const written = v8.serialize(first);
			expect(
				kept.get("cache:k")!.subarray(-written.length).equals(written),
			).toBe(reads === "bytes");
		},
	);

	test("without it, a database keeps what JSON keeps", async () => {
		const { storage } = database("bytes");
		const compute = (): { at: Date | string; raw: unknown } => ({
			at: new Date(0),
			raw: new Uint8Array([0, 255]),
		});

		await cached(compute, { storage });

		expect(await cached(compute, { storage })).toEqual({
			at: "1970-01-01T00:00:00.000Z",
			raw: { 0: 0, 1: 255 },
		});
	});

	test.each(["strings", "bytes"] as const)(
		"without it, a value that is itself bytes or a string is kept as it is (a client that reads %s)",
		async (reads) => {
			const { storage } = database(reads);
			const bytes = new Uint8Array([0, 255, 254, 128]);

			await cached(() => bytes, { storage, key: "bytes" });
			const back = await cached(() => bytes, { storage, key: "bytes" });
			expect(back).toEqual(bytes);
			expect(back).not.toBe(bytes);

			await cached(() => "héllo", { storage, key: "text" });
			expect(await cached(() => "other", { storage, key: "text" })).toBe(
				"héllo",
			);
		},
	);

	test("the two functions are called with the value alone, and can be any pair", async () => {
		const { kept, storage } = database("bytes");
		const serialize = vi.fn((value: Map<string, number>) =>
			JSON.stringify([...value]),
		);
		const deserialize = vi.fn(
			(text: string) => new Map(JSON.parse(text) as [string, number][]),
		);
		const options = {
			ctx: null,
			storage,
			key: "k",
			compute: () => new Map([["a", 1]]),
			ttl: 10,
			serialization: { serialize, deserialize },
		};

		await computeCached(options);
		const second = await computeCached(options);

		expect(second).toEqual(new Map([["a", 1]]));
		expect(serialize.mock.calls).toEqual([[new Map([["a", 1]])]]);
		expect(deserialize.mock.calls).toEqual([['[["a",1]]']]);
		// What `serialize` returned is in the database as it is, after the
		// rest of the entry.
		expect(kept.get("cache:k")!.toString().endsWith('}[["a",1]]')).toBe(true);
	});

	test("either function can return a promise", async () => {
		const options = {
			ctx: null,
			storage,
			key: "k",
			compute: () => 21,
			ttl: 10,
			serialization: {
				serialize: async (value: number) => String(value * 2),
				deserialize: async (text: string) => Number(text) / 2,
			},
		};

		expect(await computeCached(options)).toBe(21);
		expect((storage.getItem("k") as CacheEntry<string>).value).toBe("42");
		expect(await computeCached(options)).toBe(21);
	});

	test("a value that cannot be read is taken for none, and is reported", async () => {
		const ctx = makeCtx();
		const compute = vi.fn(() => "made");
		const failure = new Error("Not what this version wrote");
		const options = {
			ctx,
			storage,
			key: "k",
			compute,
			ttl: 10,
			serialization: {
				serialize: (value: string) => value,
				deserialize: vi.fn((): string => {
					throw failure;
				}),
			},
		};

		expect(await computeCached(options)).toBe("made");
		expect(ctx.reported).toEqual([]);

		expect(await computeCached(options)).toBe("made");
		expect(compute).toHaveBeenCalledTimes(2);
		expect(ctx.reported).toEqual([failure]);
	});

	test("a value that cannot be written is given, and not kept: that is reported too", async () => {
		const ctx = makeCtx();
		const made = { run: () => 1 };

		const value = await computeCached({
			ctx,
			storage,
			key: "k",
			compute: () => made,
			ttl: 10,
			serialization: copy,
		});

		expect(value).toBe(made);
		expect(storage.count).toBe(0);
		expect(ctx.reported).toHaveLength(1);
		expect((ctx.reported[0] as Error).name).toBe("DataCloneError");
	});

	test("a value that is too old to be given is not read", async () => {
		vi.useFakeTimers();
		const deserialize = vi.fn((value: number) => value);
		const options = {
			ctx: null,
			storage,
			key: "k",
			compute: () => 1,
			ttl: 10,
			swr: 10,
			serialization: { serialize: (value: number) => value, deserialize },
		};

		await computeCached(options);
		// Kept for longer than it is given for.
		storage.setItem("k", storage.getItem("k"), 60_000);

		vi.advanceTimersByTime(15_000);
		await computeCached(options);
		expect(deserialize).toHaveBeenCalledOnce();

		vi.advanceTimersByTime(25_000);
		await computeCached(options);
		expect(deserialize).toHaveBeenCalledOnce();
	});

	test("in the types, the store keeps what `serialize` returns", async () => {
		const responses: CacheStore<CacheEntry<CachedResponse>> = storage;
		const base = { ctx: null, key: "k", compute: () => 1, ttl: 10 };

		// @ts-expect-error A store of responses keeps no number.
		await computeCached({ ...base, key: "other", storage: responses });

		// And does when the number is made into a response.
		const value: number = await computeCached({
			...base,
			storage: responses,
			serialization: {
				serialize: (value: number): CachedResponse => ({
					status: 200,
					statusText: "",
					headers: [],
					body: String(value),
				}),
				deserialize: (response: CachedResponse) => Number(response.body),
			},
		});
		expect(value).toBe(1);

		// What `deserialize` takes is what `serialize` returns.
		await computeCached({
			...base,
			key: "another",
			storage,
			serialization: {
				serialize: (value: number) => String(value),
				// @ts-expect-error A string is what it is given.
				deserialize: (stored: number) => stored,
			},
		});

		// And what `serialize` takes is the value.
		await computeCached({
			...base,
			key: "a third",
			storage,
			serialization: {
				// @ts-expect-error A number is what it is given.
				serialize: (value: string) => value,
				deserialize: (stored: string) => stored,
			},
		});

		// The value's type is that of `compute`, whatever the pair is.
		const copied = await computeCached({
			...base,
			key: "a fourth",
			storage,
			serialization: copy,
		});
		expectTypeOf(copied).toEqualTypeOf<number>();
		expectTypeOf(
			await computeCached({
				...base,
				key: "a fifth",
				storage,
				serialization: v8,
			}),
		).toEqualTypeOf<number>();
	});
});
