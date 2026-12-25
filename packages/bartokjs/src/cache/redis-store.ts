import type { RedisClient } from "../session/redis-store.ts";
import {
	decodeCached,
	encodeCached,
	parseCached,
	stringifyCached,
} from "./serialization.ts";
import type { CacheStore } from "./store.ts";

export interface RedisCacheStoreOptions {
	/**
	 * The prefix of every key in the database, so that the cache's keys do
	 * not collide with other data there, or with another cache's. Two stores
	 * on one client with two prefixes are two caches.
	 * @default "cache:"
	 */
	prefix?: string;
}

// The clients take and return bytes as a `Buffer` of Node, and nothing
// else: ioredis answers "OK" to a `Uint8Array` and keeps its numbers as
// text, and node-redis throws. A client that reads bytes runs where there
// is a `Buffer`.
//
// Typed as it is used here: what it makes is given to a method that says
// that it takes a string.
const { Buffer } = globalThis as unknown as {
	Buffer?: {
		from(buffer: ArrayBufferLike, byteOffset: number, length: number): string;
	};
};

// What a string that a client returns begins with when what is under the
// key is bytes that begin with the byte of `encodeCached()`.
const FRAMED = 1;

// A bulk string in RESP, which node-redis is told the type of.
const BLOB_STRING = 36;

type Read = (key: string) => PromiseLike<Uint8Array | null>;

// How the client is asked for the bytes under a key, if it can be.
function reader(client: RedisClient): Read | undefined {
	const able = client as {
		getBuffer?: Read;
		withTypeMapping?(mapping: Record<number, unknown>): { get: Read };
	};

	// ioredis and iovalkey.
	if (typeof able.getBuffer === "function") {
		return (key) => able.getBuffer!(key);
	}

	// node-redis from version 5: a second client on the same connection,
	// which answers with bytes. Made when it is first needed.
	if (typeof able.withTypeMapping === "function") {
		let typed: { get: Read } | undefined;
		return (key) =>
			(typed ??= able.withTypeMapping!({ [BLOB_STRING]: Buffer })).get(key);
	}

	return undefined;
}

/**
 * Creates a cache store in Redis or Valkey, where each value has an
 * expiration time, after which the database deletes it.
 *
 * The client is one that the session store takes: `ioredis`, `iovalkey`,
 * or `redis` (node-redis, version 4 and later), and must be connected. The
 * database counts in seconds, so a value is kept for up to a second longer
 * than requested.
 *
 * An entry is written as bytes (see `encodeCached()`), so the body of a
 * cached response is stored at its own size. This requires a client that
 * can read bytes: `ioredis`, `iovalkey`, or `redis` from version 5.
 *
 * With any other client (version 4 of `redis`, a client that reaches the
 * database over HTTP, an object with only the three methods), an entry is
 * written as a string (see `stringifyCached()`), and a body that is not
 * UTF-8 text is a third larger in the database.
 *
 * A store whose client reads bytes also reads the entries that a store
 * whose client reads strings wrote. A store whose client reads strings
 * throws for an entry that the other kind of store wrote with a body.
 */
export function redisCacheStore(
	client: RedisClient,
	options: RedisCacheStoreOptions = {},
): CacheStore {
	const { prefix = "cache:" } = options;
	const read = reader(client);

	return {
		async getItem(key) {
			if (read) {
				const bytes = await read(prefix + key);
				return bytes === null ? undefined : decodeCached(bytes);
			}

			const text = await client.get(prefix + key);
			if (text === null) return undefined;

			if (text.charCodeAt(0) === FRAMED) {
				throw new Error(
					`The cached value under ${JSON.stringify(prefix + key)} was written as bytes, and this store's Redis client only reads strings. Use the same client library for every store that shares the prefix, or give each store its own prefix.`,
				);
			}

			return parseCached(text);
		},

		async setItem(key, value, ttl) {
			const seconds = Math.max(Math.ceil(ttl / 1000), 1);

			let kept: string;
			if (read) {
				const bytes = encodeCached(value);
				// The same bytes, as a `Buffer`, which the client's types do
				// not say that it takes.
				kept = Buffer!.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			} else {
				kept = stringifyCached(value);
			}

			if ("setex" in client) await client.setex(prefix + key, seconds, kept);
			else await client.setEx(prefix + key, seconds, kept);
		},

		async removeItem(key) {
			await client.del(prefix + key);
		},
	};
}
