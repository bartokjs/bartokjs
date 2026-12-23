import type { Awaitable } from "../composer.ts";

/**
 * A store that a cache keeps its entries in: three methods, with the names
 * that the Web Storage API and [unstorage](https://unstorage.unjs.io) use.
 *
 * A store receives the time to keep a value, and can drop the value sooner,
 * in which case the cache computes it again. A store can also keep a value
 * longer, because every cache entry records its own expiry time.
 *
 * The type parameter is the type of the values that the store can keep.
 * Most stores keep any value. The Web Cache API store only keeps
 * responses.
 */
export interface CacheStore<Value = any> {
	/**
	 * Returns the value under `key`, or `null` or `undefined` if there is
	 * none.
	 */
	getItem(key: string): Awaitable<Value | null | undefined>;
	/**
	 * Stores `value` under `key`.
	 * @param ttl The minimum time to keep the value, in milliseconds.
	 */
	setItem(key: string, value: Value, ttl: number): Awaitable<unknown>;
	/**
	 * Removes the value under `key`. A store that cannot remove a value
	 * leaves this method out.
	 */
	removeItem?(key: string): Awaitable<unknown>;
}

/** A cache entry: the value, and the times that decide its freshness. */
export interface CacheEntry<T> {
	value: T;
	/** The value's expiry time, in milliseconds since the epoch. */
	expiry: number;
	/**
	 * The milliseconds that computing the value took, for a cache that
	 * computes it again early (`xfetchBeta`).
	 */
	delta?: number;
}

/**
 * A response as a cache stores it.
 *
 * The responses that `cache()` passes to a store have complete bodies. A
 * store can return a response with a streamed body, for one request to
 * read, as the Web Cache API store does.
 */
export interface CachedResponse {
	status: number;
	statusText: string;
	/** The headers, with lowercase names. Never has a `set-cookie`. */
	headers: [name: string, value: string][];
	body: string | Uint8Array | AsyncIterable<Uint8Array> | null;
}

/**
 * Functions that a store of strings serializes a value with and parses it
 * back with. By default, the store uses JSON that preserves bytes (see
 * `stringifyCached()`).
 */
export interface CacheSerializationOptions {
	stringify(value: unknown): string;
	parse(text: string): unknown;
}
