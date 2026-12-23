import type { KvNamespace } from "../session/kv-store.ts";
import { parseCached, stringifyCached } from "./serialization.ts";
import type { CacheSerializationOptions, CacheStore } from "./store.ts";

export interface KvCacheStoreOptions {
	/**
	 * The prefix of every key in the namespace, so that the cache's keys do
	 * not collide with other data there, or with another cache's.
	 * @default "cache:"
	 */
	prefix?: string;
	serialization?: CacheSerializationOptions;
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
 */
export function kvCacheStore(
	namespace: KvNamespace,
	options: KvCacheStoreOptions = {},
): CacheStore {
	const { prefix = "cache:" } = options;
	const stringify = options.serialization?.stringify ?? stringifyCached;
	const parse = options.serialization?.parse ?? parseCached;

	return {
		async getItem(key) {
			key = prefix + key;
			if (!fits(key)) return undefined;

			const text = await namespace.get(key);
			return text === null ? undefined : parse(text);
		},

		async setItem(key, value, ttl) {
			key = prefix + key;
			if (!fits(key)) return;

			await namespace.put(key, stringify(value), {
				expirationTtl: Math.max(Math.ceil(ttl / 1000), 60),
			});
		},

		async removeItem(key) {
			key = prefix + key;
			if (fits(key)) await namespace.delete(key);
		},
	};
}
