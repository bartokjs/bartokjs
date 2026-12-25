import type { Awaitable } from "../composer.ts";
import { decodeCached, encodeCached } from "./serialization.ts";
import type { CacheStore } from "./store.ts";

/**
 * The part of a key-value store that `kvCacheStore()` uses. A Cloudflare
 * Workers KV namespace implements it as it is.
 *
 * Unlike the session store's `KvNamespace`, it takes and returns bytes.
 */
export interface KvCacheNamespace {
	get(key: string, type: "arrayBuffer"): Awaitable<ArrayBuffer | null>;
	put(
		key: string,
		value: Uint8Array,
		options: { expirationTtl: number },
	): Awaitable<unknown>;
	delete(key: string): Awaitable<unknown>;
}

export interface KvCacheStoreOptions {
	/**
	 * The prefix of every key in the namespace, so that the cache's keys do
	 * not collide with other data there, or with another cache's.
	 * @default "cache:"
	 */
	prefix?: string;
}

// KV takes no key that is longer, in bytes.
const LONGEST_KEY = 512;

let encoder: InstanceType<typeof TextEncoder> | undefined;

function fits(key: string): boolean {
	// A character is three bytes at most.
	if (key.length * 3 <= LONGEST_KEY) return true;
	if (key.length > LONGEST_KEY) return false;
	encoder ??= new TextEncoder();
	return encoder.encode(key).length <= LONGEST_KEY;
}

/**
 * Creates a cache store in a key-value store with the interface of
 * Cloudflare Workers KV.
 *
 * A namespace is a binding, which is available on each request, so the
 * store is created for each request:
 * `storage: (ctx) => kvCacheStore(ctx.env.CACHE)`.
 *
 * - KV keeps a key for at least 60 seconds, so a value with a shorter time
 *   stays that long in the namespace. The cache entry records its own
 *   expiry time.
 * - A write or a removal takes a while to reach every location (up to a
 *   minute, according to Cloudflare), so `removeItem` does not remove a
 *   value from every location at once.
 * - A key longer than 512 bytes, including its prefix, is not stored.
 *
 * An entry is written as bytes (see `encodeCached()`), so the body of a
 * cached response is stored at its own size.
 */
export function kvCacheStore(
	namespace: KvCacheNamespace,
	options: KvCacheStoreOptions = {},
): CacheStore {
	const { prefix = "cache:" } = options;

	return {
		async getItem(key) {
			key = prefix + key;
			if (!fits(key)) return undefined;

			const bytes = await namespace.get(key, "arrayBuffer");
			return bytes === null ? undefined : decodeCached(new Uint8Array(bytes));
		},

		async setItem(key, value, ttl) {
			key = prefix + key;
			if (!fits(key)) return;

			await namespace.put(key, encodeCached(value), {
				expirationTtl: Math.max(Math.ceil(ttl / 1000), 60),
			});
		},

		async removeItem(key) {
			key = prefix + key;
			if (fits(key)) await namespace.delete(key);
		},
	};
}
