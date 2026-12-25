import type { CacheStore } from "./store.ts";

export interface MemoryCacheStoreOptions {
	/**
	 * Maximum number of values.
	 * @default 1000
	 */
	maxEntries?: number;
	/**
	 * Approximate maximum size of all values together, by the sizes that
	 * `sizeOf` returns. A value that alone is larger than this is not
	 * stored.
	 * @default 67108864 (64 MiB)
	 */
	maxSize?: number;
	/**
	 * Returns a value's size. By default, the size counts the strings and
	 * the bytes in the value (a string by its length, which is its size in
	 * memory for plain ASCII and half of it otherwise), and a little for
	 * everything else in it.
	 */
	sizeOf?: (value: unknown) => number;
}

/**
 * A cache store in memory, with methods beyond those that a cache calls.
 */
export interface MemoryCacheStore extends CacheStore {
	removeItem(key: string): void;
	/** Number of values in the store, including expired ones. */
	readonly count: number;
	/** Approximate size of all values together. */
	readonly size: number;
	/** Removes every value. */
	clear(): void;
}

interface Kept {
	value: unknown;
	expires: number;
	size: number;
}

/**
 * Creates a cache store in the process's memory, with a maximum number of
 * values and a maximum total size. When there are too many values, or they
 * are too large together, the least recently used value is evicted first.
 *
 * The store is for a single process, for tests, and for a cache in front of
 * a slower cache. Each process has its own store, so the servers behind a
 * load balancer do not share their entries, and `removeItem` only removes
 * an entry from one of them.
 *
 * The store keeps the value itself, not a copy. A caller that changes the
 * value that it got from the cache changes the value that the next caller
 * gets. `computeCached()` copies a value on its way in and out when it is
 * told to (`serialization`).
 */
export function memoryCacheStore(
	options: MemoryCacheStoreOptions = {},
): MemoryCacheStore {
	const { maxEntries = 1000, maxSize = 64 * 1024 * 1024 } = options;
	const sizeOf = options.sizeOf ?? estimateSize;

	// In the order in which they were last asked for: a `Map` keeps the
	// order in which its keys were put.
	const kept = new Map<string, Kept>();
	let size = 0;

	function drop(key: string, entry: Kept): void {
		kept.delete(key);
		size -= entry.size;
	}

	return {
		getItem(key) {
			const entry = kept.get(key);
			if (!entry) return undefined;

			if (entry.expires <= Date.now()) {
				drop(key, entry);
				return undefined;
			}

			kept.delete(key);
			kept.set(key, entry);
			return entry.value;
		},

		setItem(key, value, ttl) {
			const before = kept.get(key);
			if (before) drop(key, before);

			const entry: Kept = {
				value,
				expires: Date.now() + ttl,
				size: sizeOf(value),
			};
			if (!(ttl > 0) || entry.size > maxSize) return;

			kept.set(key, entry);
			size += entry.size;

			for (const [oldest, entry] of kept) {
				if (kept.size <= maxEntries && size <= maxSize) break;
				drop(oldest, entry);
			}
		},

		removeItem(key) {
			const entry = kept.get(key);
			if (entry) drop(key, entry);
		},

		get count() {
			return kept.size;
		},

		get size() {
			return size;
		},

		clear() {
			kept.clear();
			size = 0;
		},
	};
}

// About how large a value is: what is large in what a cache keeps is a
// string or bytes, so those are counted, and the rest is a guess.
function estimateSize(value: unknown, depth = 0): number {
	if (typeof value === "string") return value.length;
	if (typeof value !== "object" || value === null) return 8;
	if (value instanceof Uint8Array) return value.byteLength;
	if (depth > 8) return 8;

	let size = 16;
	if (Array.isArray(value)) {
		for (const item of value) size += estimateSize(item, depth + 1);
	} else {
		for (const key in value) {
			size +=
				key.length +
				estimateSize((value as Record<string, unknown>)[key], depth + 1);
		}
	}

	return size;
}
