import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { computeCached, type ComputeCachedOptions } from "./compute-cached.ts";
import { memoryCacheStore, type MemoryCacheStore } from "./memory-store.ts";
import { redisCacheStore } from "./redis-store.ts";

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
		const compute = vi.fn(() => ({
			name: "Ada",
			tags: ["a", "b"],
			raw: new Uint8Array([1, 2, 255]),
		}));

		const first = await cached(compute, { storage: redis });
		const second = await cached(compute, { storage: redis });

		expect(second).toEqual(first);
		expect(second).not.toBe(first);
		expect(second.raw).toBeInstanceOf(Uint8Array);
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
