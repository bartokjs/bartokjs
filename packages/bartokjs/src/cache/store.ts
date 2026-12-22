import type { Awaitable } from "../composer.ts";

/**
 * Where a cache keeps what it has: three methods, by the names that the
 * Web Storage API and [unstorage](https://unstorage.unjs.io) have for them.
 *
 * A store is told for how long to keep a value, and may forget it sooner: a
 * cache asks again. It need not forget it in time either, since what is
 * kept says itself until when it is good.
 *
 * The type parameter is what the store can keep. Most keep anything; the
 * one of the Web Cache API keeps responses only.
 */
export interface CacheStore<Value = any> {
	/** What is kept under `key`, or `null` or `undefined` for nothing. */
	getItem(key: string): Awaitable<Value | null | undefined>;
	/**
	 * Keeps `value` under `key`.
	 * @param ttl For how many milliseconds, at least.
	 */
	setItem(key: string, value: Value, ttl: number): Awaitable<unknown>;
	/** Forgets what is under `key`. A store that cannot leaves it out. */
	removeItem?(key: string): Awaitable<unknown>;
}

/** What a cache keeps of a value: the value, and what says how good it is. */
export interface CacheEntry<T> {
	value: T;
	/** Until when the value is fresh, in milliseconds since the epoch. */
	expiry: number;
	/**
	 * How many milliseconds the value took to make, for a cache that makes
	 * it again early (`xfetchBeta`).
	 */
	delta?: number;
}

/**
 * A response as a cache keeps it.
 *
 * What `cache()` gives a store has a body that is whole. A store may give
 * back one that is a stream, for one request to read, as the store of the
 * Web Cache API does.
 */
export interface CachedResponse {
	status: number;
	statusText: string;
	/** The headers, each name in lower case. There is no `set-cookie`. */
	headers: [name: string, value: string][];
	body: string | Uint8Array | AsyncIterable<Uint8Array> | null;
}

/**
 * How a store that keeps strings writes a value as one, and reads it back.
 * Without it, that is JSON in which bytes are kept: see `stringifyCached`.
 */
export interface CacheSerializationOptions {
	stringify(value: unknown): string;
	parse(text: string): unknown;
}
