// The store in Redis or Valkey. What it asks of a client is tested with
// clients that are made up. That its script counts as a store is to count
// is tested against a database, where one is named in the environment
// variable `BARTOK_TEST_REDIS` as `host:port`: without it those are
// skipped.
import {
	afterAll,
	beforeAll,
	describe,
	expect,
	expectTypeOf,
	it,
} from "vitest";
import { respClient, type RespClient } from "./fixture-resp.ts";
import { redisRateLimitStore, type RedisScriptClient } from "./redis-store.ts";
import { storeChecks, type StoreUnderTest } from "./store-checks.ts";

describe("what the store asks of a client", () => {
	// What the script would answer: it passed, nothing was counted before,
	// and a quarter of a window of a minute is over.
	const answer = [1, "0", "2", 15_000];

	it("spells a script as ioredis does", async () => {
		const asked: unknown[][] = [];
		const store = redisRateLimitStore({
			eval: (...args: unknown[]) => {
				asked.push(args);
				return Promise.resolve(answer);
			},
			evalsha: () => {},
			del: (key: string) => {
				asked.push(["del", key]);
				return Promise.resolve(1);
			},
		});

		expect(await store.hit("a", { limit: 5, window: 60, cost: 1 })).toEqual({
			allowed: true,
			remaining: 2,
			retryAfter: 0,
			reset: 105,
		});
		expect(asked[0]!.slice(1)).toEqual([1, "rate:a", "5", "60000", "1"]);
		expect(asked[0]![0]).toMatch(/redis\.call\('TIME'\)/);

		await store.reset!("a");
		expect(asked[1]).toEqual(["del", "rate:a"]);
	});

	it("spells a script as node-redis does", async () => {
		const asked: unknown[][] = [];
		const store = redisRateLimitStore(
			{
				eval: (...args: unknown[]) => {
					asked.push(args);
					return Promise.resolve(answer);
				},
				evalSha: () => {},
				del: () => Promise.resolve(1),
			},
			{ prefix: "limits:" },
		);

		const passed = await store.hit("a", { limit: 5, window: 0.5, cost: 2 });
		expect(passed.allowed).toBe(true);
		expect(asked[0]!.slice(1)).toEqual([
			{ keys: ["limits:a"], arguments: ["5", "500", "2"] },
		]);
	});

	it("takes what the script decided, and says when it would pass", async () => {
		const store = redisRateLimitStore({
			// Refused: four of five are counted, and the cost is two.
			eval: () => Promise.resolve([0, "0", "4", 30_000]),
			evalsha: () => {},
			del: () => Promise.resolve(1),
		});

		expect(await store.hit("a", { limit: 5, window: 60, cost: 2 })).toEqual({
			allowed: false,
			remaining: 1,
			// The rest of this window, and a quarter of the next.
			retryAfter: 45,
			reset: 90,
		});
	});

	it("is what the client of the tests is, in the types", () => {
		expectTypeOf<RespClient>().toExtend<RedisScriptClient>();
	});
});

const named = process.env.BARTOK_TEST_REDIS;

describe.skipIf(!named)("the store in a database", () => {
	let client: RespClient;
	// How far the clock of the database is ahead of ours.
	let ahead = 0;
	let made = 0;
	const run = `test-${Date.now()}-${Math.random().toString(36).slice(2)}:`;
	const [host = "", port = ""] = (named ?? "").split(":");

	beforeAll(async () => {
		client = await respClient(host, Number(port));
		const before = Date.now();
		const [seconds, micros] = (await client.send("TIME")) as [string, string];
		const theirs = Number(seconds) * 1000 + Number(micros) / 1000;
		ahead = theirs - (before + Date.now()) / 2;
	});

	afterAll(async () => {
		const keys = (await client.send("KEYS", run + "*")) as string[];
		for (const key of keys) await client.send("UNLINK", key);
		client.close();
	});

	const sleep = (ms: number) =>
		new Promise<void>((resolve) => setTimeout(resolve, ms));

	const under: StoreUnderTest = {
		// Each its own keys, so that the checks can run at the same time.
		make: () => redisRateLimitStore(client, { prefix: `${run}${made++}:` }),
		async goTo(window, seconds) {
			const length = window * 1000;
			const now = Date.now() + ahead;
			// A little into it: a timer may fire a moment early, and the time
			// would still be in the window before, which the next call would
			// then take for the one to leave.
			const target =
				(Math.floor(now / length) + 1) * length + seconds * 1000 + 3;
			for (;;) {
				const left = target - (Date.now() + ahead);
				if (left <= 0) return;
				await sleep(left);
			}
		},
		forward: (seconds) => sleep(seconds * 1000),
		window: 1,
		slack: 0.03,
	};

	// A machine that is busy with something else is late by more than
	// the slack, now and then (seen on a runner): tried again.
	for (const [name, check] of Object.entries(storeChecks(under))) {
		it.concurrent(name, { timeout: 20_000, retry: 2 }, check);
	}

	it("has a key forgotten by the database two windows after its own began", async () => {
		const store = redisRateLimitStore(client, { prefix: run + "ttl:" });
		await under.goTo!(1, 0.5);
		await store.hit("a", { limit: 5, window: 1, cost: 1 });

		const ttl = (await client.send("PTTL", run + "ttl:a")) as number;
		expect(ttl).toBeGreaterThan(1400);
		expect(ttl).toBeLessThanOrEqual(1500);

		// A look counts nothing, and so keeps nothing.
		await store.hit("b", { limit: 5, window: 1, cost: 0 });
		expect(await client.send("EXISTS", run + "ttl:b")).toBe(0);
	});

	it("counts once for clients that ask at the same time", async () => {
		const store = redisRateLimitStore(client, { prefix: run + "race:" });
		const other = await respClient(host, Number(port));
		const second = redisRateLimitStore(other, { prefix: run + "race:" });
		await under.goTo!(1, 0.1);

		const answers = await Promise.all(
			Array.from({ length: 200 }, (_, i) =>
				(i % 2 ? store : second).hit("a", { limit: 50, window: 1, cost: 1 }),
			),
		);
		other.close();
		expect(answers.filter((answer) => answer.allowed)).toHaveLength(50);
	});
});
