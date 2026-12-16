import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryRateLimitStore } from "./memory-store.ts";
import { STORE_CHECKS, type StoreUnderTest } from "./store-checks.ts";
import { slidingWindow } from "./store.ts";

// The clock is the test's: the time goes on to a place in a window of its
// own choosing.
function goTo(window: number, seconds: number): Promise<void> {
	const length = window * 1000;
	const next = (Math.floor(Date.now() / length) + 1) * length;
	vi.setSystemTime(next + seconds * 1000);
	return Promise.resolve();
}

function forward(seconds: number): Promise<void> {
	vi.setSystemTime(Date.now() + seconds * 1000);
	return Promise.resolve();
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.UTC(2026, 0, 1));
});

afterEach(() => vi.useRealTimers());

describe("the store in memory", () => {
	const under: StoreUnderTest = {
		make: () => memoryRateLimitStore(),
		goTo,
		forward,
	};

	for (const [name, check] of Object.entries(STORE_CHECKS)) {
		it(name, () => check(under));
	}

	it("answers at once", () => {
		const store = memoryRateLimitStore();
		expect(store.hit("a", { limit: 1, window: 10, cost: 1 })).toEqual({
			allowed: true,
			remaining: 0,
			retryAfter: 0,
			reset: 20,
		});
	});

	it("starts again for a key that is asked with another window", async () => {
		const store = memoryRateLimitStore();
		await goTo(10, 0);
		store.hit("a", { limit: 1, window: 10, cost: 1 });
		expect(store.hit("a", { limit: 1, window: 60, cost: 1 }).allowed).toBe(
			true,
		);
		expect(store.count).toBe(1);
	});

	it("forgets what counts nothing any more when new keys come", async () => {
		const store = memoryRateLimitStore();
		await goTo(10, 0);
		for (let i = 0; i < 100; i++) {
			store.hit(`old-${i}`, { limit: 5, window: 10, cost: 1 });
		}

		expect(store.count).toBe(100);

		// Within two windows they still count.
		await goTo(10, 9);
		store.hit("kept", { limit: 5, window: 10, cost: 1 });
		expect(store.count).toBe(101);

		// It looks once in a while, not for every new key.
		await goTo(10, 1);
		store.hit("soon", { limit: 5, window: 10, cost: 1 });
		expect(store.count).toBe(102);

		await forward(8.9);
		store.hit("new", { limit: 5, window: 10, cost: 1 });
		expect(store.count).toBe(3);
	});

	it("keeps no more keys than it may, and forgets the one whose window is oldest", async () => {
		const store = memoryRateLimitStore({ maxKeys: 3 });
		await goTo(10, 0);
		for (const key of ["a", "b", "c"]) {
			store.hit(key, { limit: 1, window: 10, cost: 1 });
		}

		// A new window for "a": it is the youngest now.
		await goTo(10, 0);
		store.hit("a", { limit: 1, window: 10, cost: 0 });

		store.hit("d", { limit: 1, window: 10, cost: 1 });
		expect(store.count).toBe(3);
		// "b" went, and so can start again; "a" is still counted.
		expect(store.hit("a", { limit: 1, window: 10, cost: 1 }).allowed).toBe(
			false,
		);
		expect(store.hit("b", { limit: 1, window: 10, cost: 1 }).allowed).toBe(
			true,
		);
	});

	it("forgets everything when told to", () => {
		const store = memoryRateLimitStore();
		store.hit("a", { limit: 1, window: 10, cost: 1 });
		store.clear();
		expect(store.count).toBe(0);
		expect(store.hit("a", { limit: 1, window: 10, cost: 1 }).allowed).toBe(
			true,
		);
	});

	it("refuses a number of keys that is none", () => {
		expect(() => memoryRateLimitStore({ maxKeys: 0 })).toThrow(/maxKeys/);
	});
});

describe("slidingWindow", () => {
	it("never lets more than the limit through at once, whatever came before", () => {
		// A store that counts as the one in memory does, asked at random
		// times: what passed in any stretch that is shorter than what was
		// left of a window is within the limit.
		const limit = 20;
		const window = 10;
		let seed = 12345;
		const random = () => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed / 0x7fffffff;
		};

		let index = 0;
		let previous = 0;
		let current = 0;
		const passed: number[] = [];

		for (let now = 0; now < 500; now += random() * 0.3) {
			const at = Math.floor(now / window);
			if (at !== index) {
				previous = at === index + 1 ? current : 0;
				current = 0;
				index = at;
			}

			const answer = slidingWindow(previous, current, (now % window) / window, {
				limit,
				window,
				cost: 1,
			});
			expect(answer.remaining).toBeGreaterThanOrEqual(0);
			if (answer.allowed) {
				current++;
				passed.push(now);
			} else {
				expect(answer.retryAfter).toBeGreaterThan(0);
				expect(answer.retryAfter).toBeLessThanOrEqual(2 * window);
			}
		}

		// Asked some sixty times in a second, so most were refused.
		expect(passed.length).toBeLessThan(500 * (limit / window) * 1.2);
		expect(passed.length).toBeGreaterThan(500 * (limit / window) * 0.8);

		// In one instant (a tenth of a second) no more than the limit: here
		// far less, since what passes is spread.
		for (let i = 0; i < passed.length; i++) {
			let j = i;
			while (j < passed.length && passed[j]! - passed[i]! < 0.1) j++;
			expect(j - i).toBeLessThanOrEqual(limit);
		}

		// And over any stretch of the length of a window, less than twice it.
		for (let i = 0; i < passed.length; i++) {
			let j = i;
			while (j < passed.length && passed[j]! - passed[i]! < window) j++;
			expect(j - i).toBeLessThan(2 * limit);
		}
	});
});
