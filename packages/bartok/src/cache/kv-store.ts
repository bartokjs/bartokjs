import type { KvNamespace } from "../session/kv-store.ts";
import { parseCached, stringifyCached } from "./serialization.ts";
import type { CacheSerializationOptions, CacheStore } from "./store.ts";

export interface KvCacheStoreOptions {
	/**
	 * What every key has before it in the namespace, so that a cache does
	 * not meet what else is kept there, or another cache.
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
 * Keeps what a cache has in a key-value store with the interface of
 * Cloudflare Workers KV.
 *
 * A namespace is a binding, which comes with each request, so the store
 * is made for each request: `storage: (ctx) => kvCacheStore(ctx.env.CACHE)`.
 *
 * - KV keeps a key for 60 seconds at least, so a value with less stays
 *   that long in the namespace. The cache knows by itself until when it is
 *   good.
 * - What was written or removed is seen everywhere only after a while (up
 *   to a minute, as Cloudflare has it), so `removeItem` does not take a
 *   value away from every place at once.
 * - A key of more than 512 bytes with its prefix is not kept.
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
