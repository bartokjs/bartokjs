import type { RedisClient } from "../session/redis-store.ts";
import { parseCached, stringifyCached } from "./serialization.ts";
import type { CacheSerializationOptions, CacheStore } from "./store.ts";

export interface RedisCacheStoreOptions {
	/**
	 * The prefix of every key in the database, so that the cache's keys do
	 * not collide with other data there, or with another cache's. Two stores
	 * on one client with two prefixes are two caches.
	 * @default "cache:"
	 */
	prefix?: string;
	serialization?: CacheSerializationOptions;
}

/**
 * Creates a cache store in Redis or Valkey, where each value has an
 * expiration time, after which the database deletes it.
 *
 * The client is one that the session store takes: `ioredis`, `iovalkey`,
 * or `redis` (node-redis, version 4 and later), and must be connected. The
 * database counts in seconds, so a value is kept for up to a second longer
 * than requested.
 */
export function redisCacheStore(
	client: RedisClient,
	options: RedisCacheStoreOptions = {},
): CacheStore {
	const { prefix = "cache:" } = options;
	const stringify = options.serialization?.stringify ?? stringifyCached;
	const parse = options.serialization?.parse ?? parseCached;

	return {
		async getItem(key) {
			const text = await client.get(prefix + key);
			return text === null ? undefined : parse(text);
		},

		async setItem(key, value, ttl) {
			const seconds = Math.max(Math.ceil(ttl / 1000), 1);
			const text = stringify(value);

			if ("setex" in client) await client.setex(prefix + key, seconds, text);
			else await client.setEx(prefix + key, seconds, text);
		},

		async removeItem(key) {
			await client.del(prefix + key);
		},
	};
}
