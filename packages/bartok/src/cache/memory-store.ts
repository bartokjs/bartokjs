import type { CacheStore } from "./store.ts";

export interface MemoryCacheStoreOptions {
	/**
	 * How many values are kept at most.
	 * @default 1000
	 */
	maxEntries?: number;
	/**
	 * How large the values may be together, about, by what `sizeOf` says of
	 * each. A value that is larger than this by itself is not kept.
	 * @default 67108864 (64 MiB)
	 */
	maxSize?: number;
	/**
	 * Says how large a value is. Without it, the strings and the bytes in
	 * the value are counted (a string by its length, which is its size in
	 * memory when it is plain ASCII and half of it otherwise), and a little
	 * for each other thing in it.
	 */
	sizeOf?: (value: unknown) => number;
}

/** A store in memory, and what can be asked of it beside what a cache asks. */
export interface MemoryCacheStore extends CacheStore {
	removeItem(key: string): void;
	/** How many values are kept, with those that are no longer good. */
	readonly count: number;
	/** How large they are together, about. */
	readonly size: number;
	/** Forgets everything. */
	clear(): void;
}

interface Kept {
	value: unknown;
	expires: number;
	size: number;
}

/**
 * A store in the memory of the process, which keeps no more than it is told
 * to: when there are too many values, or when they are too large together,
 * the one that was asked for longest ago goes first.
 *
 * It is the store for one process, for tests, and for a cache in front of a
 * slower one. Each process has its own, so several servers behind a
 * balancer do not share what they keep, and `removeItem` reaches one of
 * them.
 *
 * What is kept is the value itself and not a copy: who changes what they
 * got from the cache changes what the next one gets.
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
