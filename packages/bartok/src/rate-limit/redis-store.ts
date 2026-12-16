import {
	slidingWindow,
	type RateLimitAnswer,
	type RateLimitStore,
} from "./store.ts";

/**
 * What the store needs of a client for Redis or Valkey: `del`, and a way to
 * run a script, which the clients spell in two ways. `ioredis` and
 * `iovalkey` take the keys and the arguments one after the other, and
 * `redis` (node-redis, version 4 and later) takes them in an object. Which
 * one a client is, is told by how it spells `EVALSHA`, which is not used.
 */
export type RedisScriptClient = {
	del(key: string): PromiseLike<unknown>;
} & (
	| {
			eval(
				script: string,
				numberOfKeys: number,
				...keysAndArguments: string[]
			): PromiseLike<unknown>;
			evalsha: unknown;
	  }
	| {
			eval(
				script: string,
				options: { keys: string[]; arguments: string[] },
			): PromiseLike<unknown>;
			evalSha: unknown;
	  }
);

export interface RedisRateLimitStoreOptions {
	/**
	 * What every key has before it in the database, so that a limiter does
	 * not meet what else is kept there.
	 * @default "rate:"
	 */
	prefix?: string;
}

// Reads the two counts of a key, decides, and counts, in one step: a
// script runs by itself in the database. It answers with what it decided
// and what it read, and the rest is worked out here (`slidingWindow`).
//
// The time is the database's, so every server that asks counts by one
// clock. A key is a hash: the window that it is of (`i`), its length in
// milliseconds (`l`), what it counted (`c`) and what the window before did
// (`p`). It is forgotten two windows after its own began.
const SCRIPT = `
local limit = tonumber(ARGV[1])
local length = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local index = math.floor(now / length)
local kept = redis.call('HMGET', KEYS[1], 'i', 'l', 'c', 'p')
local current = 0
local previous = 0
if kept[1] and tonumber(kept[2]) == length then
	local was = tonumber(kept[1])
	if was == index then
		current = tonumber(kept[3])
		previous = tonumber(kept[4])
	elseif was == index - 1 then
		previous = tonumber(kept[3])
	end
end
local into = now - index * length
local needed = cost
if cost == 0 then needed = 1 end
local allowed = 0
if previous * (1 - into / length) + current + needed <= limit + 1e-9 then
	allowed = 1
	if cost > 0 then
		redis.call('HSET', KEYS[1], 'i', index, 'l', length, 'c', string.format('%.17g', current + cost), 'p', string.format('%.17g', previous))
		redis.call('PEXPIRE', KEYS[1], (index + 2) * length - now)
	end
end
return { allowed, string.format('%.17g', previous), string.format('%.17g', current), into }
`;

/**
 * Counts in Redis or Valkey, so that every server which asks the same
 * database counts together: the limit holds for all of them.
 *
 * The client is `ioredis`, `iovalkey`, or `redis` (node-redis, version 4
 * and later), connected. It is asked once for each request, with a script
 * (`EVAL`), since reading a count and adding to it have to be one step:
 * what is refused is not counted. The windows are by the clock of the
 * database.
 */
export function redisRateLimitStore(
	client: RedisScriptClient,
	options: RedisRateLimitStoreOptions = {},
): RateLimitStore {
	const { prefix = "rate:" } = options;

	return {
		async hit(key, hit): Promise<RateLimitAnswer> {
			const length = Math.round(hit.window * 1000);
			const limit = String(hit.limit);
			const cost = String(hit.cost);

			const answer = (await ("evalsha" in client
				? client.eval(SCRIPT, 1, prefix + key, limit, String(length), cost)
				: client.eval(SCRIPT, {
						keys: [prefix + key],
						arguments: [limit, String(length), cost],
					}))) as [unknown, unknown, unknown, unknown];

			return slidingWindow(
				Number(answer[1]),
				Number(answer[2]),
				Number(answer[3]) / length,
				hit,
				Number(answer[0]) === 1,
			);
		},

		async reset(key) {
			await client.del(prefix + key);
		},
	};
}
