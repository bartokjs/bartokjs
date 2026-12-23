import {
	slidingWindow,
	type RateLimitAnswer,
	type RateLimitHit,
	type RateLimitStore,
} from "./store.ts";

export interface MemoryRateLimitStoreOptions {
	/**
	 * Maximum number of keys. Beyond that, the keys whose windows began
	 * longest ago are dropped, a sixteenth of all keys at a time, and their
	 * counts start again.
	 * @default 100000
	 */
	maxKeys?: number;
}

/**
 * A rate limit store in memory, with methods beyond those that a limiter
 * calls.
 */
export interface MemoryRateLimitStore extends RateLimitStore {
	hit(key: string, hit: RateLimitHit): RateLimitAnswer;
	reset(key: string): void;
	/**
	 * Number of keys in the store, including those whose counts have
	 * expired.
	 */
	readonly count: number;
	/** Clears every count. */
	clear(): void;
}

interface Counted {
	// Which window `current` is of: the time over the length of a window.
	index: number;
	// The length of a window, in milliseconds.
	length: number;
	current: number;
	previous: number;
}

/**
 * Creates a rate limit store in the process's memory: a sliding window,
 * counted in two fixed windows (see `slidingWindow()`).
 *
 * The store is for a single process, and for tests. **Each process has its
 * own store.** Behind a load balancer, every server lets the whole limit
 * through, and so does every isolate of a worker. A limit that applies to
 * all of them requires a store that they share.
 *
 * The store returns its results synchronously, without a promise, and
 * starts no timer. Expired counts are dropped when new keys arrive.
 */
export function memoryRateLimitStore(
	options: MemoryRateLimitStoreOptions = {},
): MemoryRateLimitStore {
	const { maxKeys = 100_000 } = options;
	if (!(maxKeys >= 1)) {
		throw new TypeError(
			`memoryRateLimitStore: maxKeys must be a number, 1 or more, not ${String(maxKeys)}`,
		);
	}

	// In the order in which their windows began: a key is put at the end
	// when a new window begins for it, so what counts nothing any more is at
	// the front.
	const kept = new Map<string, Counted>();
	// When to look next for what counts nothing any more, and the longest
	// window that was seen, which is how long that takes.
	let sweepAt = 0;
	let longest = 0;

	function sweep(now: number): void {
		for (const [key, entry] of kept) {
			// Two windows after its own began, it counts nothing.
			if (now >= (entry.index + 2) * entry.length) kept.delete(key);
		}

		sweepAt = now + longest;
	}

	return {
		hit(key, hit) {
			const length = hit.window * 1000;
			const now = Date.now();
			const index = Math.floor(now / length);

			let entry = kept.get(key);
			if (entry === undefined || entry.length !== length) {
				if (entry === undefined) {
					if (length > longest) longest = length;
					// Not for every new key: a flood of them would have each
					// one read all the others.
					if (now >= sweepAt) sweep(now);
					if (kept.size >= maxKeys) {
						// Many at once: a `Map` that keeps losing its first key
						// takes ever longer to find it, and a flood of new keys
						// would make every request slow.
						let extra = Math.max(1, maxKeys >> 4);
						for (const old of kept.keys()) {
							kept.delete(old);
							if (--extra === 0) break;
						}
					}
				} else {
					kept.delete(key);
				}

				entry = { index, length, current: 0, previous: 0 };
				kept.set(key, entry);
			} else if (entry.index !== index) {
				entry.previous = entry.index === index - 1 ? entry.current : 0;
				entry.current = 0;
				entry.index = index;
				kept.delete(key);
				kept.set(key, entry);
			}

			const answer = slidingWindow(
				entry.previous,
				entry.current,
				(now - index * length) / length,
				hit,
			);
			if (answer.allowed) entry.current += hit.cost;

			return answer;
		},

		reset(key) {
			kept.delete(key);
		},

		get count() {
			return kept.size;
		},

		clear() {
			kept.clear();
			sweepAt = 0;
		},
	};
}
