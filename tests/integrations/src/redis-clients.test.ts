// The three stores for Redis or Valkey (the rate limiter's, the cache's
// and the sessions') with the clients that their pages name: ioredis,
// iovalkey and node-redis. The core's own tests have a client of their
// own, so this is where the way that each library is called is run.
//
// It needs a database, named in `BARTOK_TEST_REDIS` as `host:port`, as for
// the core, and is skipped without it.
import { bartok, json, text } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import {
	cache,
	computeCached,
	encodeCached,
	redisCacheStore,
	stringifyCached,
	type RedisClient,
} from "bartokjs/cache";
import { createFetchHandler } from "bartokjs/fetch";
import {
	redisRateLimitStore,
	type RedisScriptClient,
} from "bartokjs/rate-limit";
import { RedisSessionStore, session } from "bartokjs/session";
import { rateLimitStoreChecks } from "bartokjs/store-checks";
import { Redis as IoRedis } from "ioredis";
import { Valkey as IoValkey } from "iovalkey";
import { createClient } from "redis";
import {
	afterAll,
	beforeAll,
	describe,
	expect,
	expectTypeOf,
	it,
} from "vitest";
import * as v8 from "node:v8";

const named = process.env.BARTOK_TEST_REDIS;
const [host = "", port = ""] = (named ?? "").split(":");

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

type Client = RedisScriptClient & RedisClient;

interface Library {
	name: string;
	connect(): Promise<Client>;
	close(client: Client): Promise<unknown>;
}

const libraries: Library[] = [
	{
		name: "ioredis",
		connect: () => Promise.resolve(new IoRedis(Number(port), host)),
		close: (client) => (client as IoRedis).quit(),
	},
	{
		name: "iovalkey",
		connect: () => Promise.resolve(new IoValkey(Number(port), host)),
		close: (client) => (client as IoValkey).quit(),
	},
	{
		name: "redis",
		async connect() {
			const client = createClient({ url: `redis://${host}:${port}` });
			await client.connect();
			return client;
		},
		close: (client) => (client as ReturnType<typeof createClient>).close(),
	},
];

describe("the clients, in the types", () => {
	it("are what the stores take", () => {
		expectTypeOf<IoRedis>().toExtend<Client>();
		expectTypeOf<IoValkey>().toExtend<Client>();
		expectTypeOf<ReturnType<typeof createClient>>().toExtend<Client>();
	});
});

describe.skipIf(!named).each(libraries)(
	"the stores for Redis with $name",
	({ connect, close }) => {
		let client: Client;
		// A second one, to look at the database with: its clock, and what
		// is left in it.
		let look: IoRedis;
		// How far the clock of the database is ahead of ours.
		let ahead = 0;
		let made = 0;
		const run = `test-${Date.now()}-${Math.random().toString(36).slice(2)}:`;

		beforeAll(async () => {
			client = await connect();
			look = new IoRedis(Number(port), host);

			// Asked when the connection is there, or the time that it took
			// to connect would be counted as the way there alone.
			await look.ping();
			const before = Date.now();
			const [seconds = 0, micros = 0] = await look.time();
			ahead = seconds * 1000 + micros / 1000 - (before + Date.now()) / 2;

			// The checks hold a store to a few hundredths of a second, which
			// the first script of a client that has run nothing yet can miss.
			await redisRateLimitStore(client, { prefix: run + "first:" }).hit("a", {
				limit: 1,
				window: 1,
				cost: 0,
			});
		});

		afterAll(async () => {
			const keys = await look.keys(run + "*");
			if (keys.length > 0) await look.unlink(...keys);
			await look.quit();
			await close(client);
		});

		// The windows are by the database's clock, which is waited for.
		const goTo = async (window: number, seconds: number) => {
			const length = window * 1000;
			const now = Date.now() + ahead;
			const target =
				(Math.floor(now / length) + 1) * length + seconds * 1000 + 3;
			for (;;) {
				const left = target - (Date.now() + ahead);
				if (left <= 0) return;
				await sleep(left);
			}
		};

		describe("the rate limiter's", () => {
			const checks = rateLimitStoreChecks({
				// Each its own keys, so that the checks can run at the same time.
				make: () => redisRateLimitStore(client, { prefix: `${run}${made++}:` }),
				goTo,
				forward: (seconds) => sleep(seconds * 1000),
				window: 1,
				slack: 0.03,
			});

			// A machine that is busy with something else is late by more than
			// the slack, now and then (seen on a runner): tried again.
			for (const [name, check] of Object.entries(checks)) {
				it.concurrent(name, { timeout: 20_000, retry: 2 }, check);
			}

			it("counts once for clients that ask at the same time", async () => {
				const other = await connect();
				const first = redisRateLimitStore(client, { prefix: run + "race:" });
				const second = redisRateLimitStore(other, { prefix: run + "race:" });
				await goTo(1, 0.1);

				const answers = await Promise.all(
					Array.from({ length: 200 }, (_, i) =>
						(i % 2 ? first : second).hit("a", {
							limit: 50,
							window: 1,
							cost: 1,
						}),
					),
				);
				await close(other);

				expect(answers.filter((answer) => answer.allowed)).toHaveLength(50);
			});

			it("forgets a key that is reset", async () => {
				const store = redisRateLimitStore(client, { prefix: run + "reset:" });
				await store.hit("a", { limit: 5, window: 60, cost: 1 });
				expect(await look.exists(run + "reset:a")).toBe(1);

				await store.reset!("a");
				expect(await look.exists(run + "reset:a")).toBe(0);
			});
		});

		describe("the cache's", () => {
			it("keeps a value for its time, and forgets one that is removed", async () => {
				const store = redisCacheStore(client, { prefix: run + "cache:" });
				const entry = { value: { text: "héllo", list: [1, 2] }, expiry: 1 };

				expect(await store.getItem("none")).toBeUndefined();

				await store.setItem("a", entry, 1500);
				expect(await store.getItem("a")).toEqual(entry);
				// Whole seconds, rounded up.
				expect(await look.ttl(run + "cache:a")).toBe(2);

				await store.removeItem!("a");
				expect(await store.getItem("a")).toBeUndefined();

				await store.setItem("b", entry, 1000);
				await sleep(1300);
				expect(await store.getItem("b")).toBeUndefined();
			});

			// Every byte there is, so that anything on the way that takes
			// them for text shows.
			const every = new Uint8Array(256).map((_, i) => i);

			it("keeps the bytes of a value as they are, and gives them back", async () => {
				const store = redisCacheStore(client, { prefix: run + "bytes:" });
				const entry = {
					value: {
						status: 200,
						statusText: "",
						headers: [["content-type", "image/webp"]],
						body: every,
					},
					expiry: 1,
				};

				await store.setItem("a", entry, 60_000);

				const kept = await look.getBuffer(run + "bytes:a");
				expect(new Uint8Array(kept!)).toEqual(encodeCached(entry));
				expect(new Uint8Array(kept!.subarray(-256))).toEqual(every);

				const back = (await store.getItem("a")) as typeof entry;
				expect(back).toEqual(entry);
				expect(back.value.body).toBeInstanceOf(Uint8Array);
				expect(Buffer.isBuffer(back.value.body)).toBe(false);

				// Another library's store reads it.
				const other = redisCacheStore(look, { prefix: run + "bytes:" });
				expect(await other.getItem("a")).toEqual(entry);
			});

			it("reads what a client that only reads strings wrote", async () => {
				const store = redisCacheStore(client, { prefix: run + "strings:" });
				const entry = {
					value: { status: 200, statusText: "", headers: [], body: every },
					expiry: 1,
				};

				await look.setex(run + "strings:a", 60, stringifyCached(entry));

				expect(await store.getItem("a")).toEqual(entry);
			});

			it("keeps what `node:v8` wrote of a value, for `computeCached()`", async () => {
				const compute = (): { at: Date; ids: Set<number> } => ({
					at: new Date(++made),
					ids: new Set([1, 2]),
				});
				const options = {
					ctx: null,
					storage: redisCacheStore(client, { prefix: run + "values:" }),
					key: "a",
					compute,
					ttl: 60,
					serialization: v8,
				};

				const first = await computeCached(options);
				const second = await computeCached(options);

				expect(second).toEqual(first);
				expect(second).not.toBe(first);
				expect(second.at).toBeInstanceOf(Date);
				expect(second.ids.has(2)).toBe(true);
			});

			it("is what `cache()` keeps a response in, whatever its body", async () => {
				let made = 0;
				const app = bartok().get(
					"/",
					cache({
						storage: redisCacheStore(client, { prefix: run + "images:" }),
						ttl: 60,
					}),
					() => {
						made++;
						return new Response(every, {
							headers: { "content-type": "image/webp" },
						});
					},
				);
				const handle = createFetchHandler(app.createHandler());

				const first = await handle(new Request("http://localhost/"));
				expect(new Uint8Array(await first.arrayBuffer())).toEqual(every);

				// A body that is a stream is kept once it has been sent, behind
				// the response.
				let key: string | undefined;
				await expect
					.poll(async () => ([key] = await look.keys(run + "images:*")))
					.toHaveLength(1);

				// The body, as it is, at the end of what is in the database.
				const kept = await look.getBuffer(key!);
				expect(new Uint8Array(kept!.subarray(-256))).toEqual(every);

				const second = await handle(new Request("http://localhost/"));
				expect(second.headers.get("content-type")).toBe("image/webp");
				expect(new Uint8Array(await second.arrayBuffer())).toEqual(every);
				expect(made).toBe(1);
			});

			it("is what `cache()` keeps responses in", async () => {
				let made = 0;
				const app = bartok().get(
					"/",
					cache({
						storage: redisCacheStore(client, { prefix: run + "pages:" }),
						ttl: 60,
					}),
					() => json({ made: ++made }),
				);
				const handle = createFetchHandler(app.createHandler());

				const first = await handle(new Request("http://localhost/"));
				expect(await first.json()).toEqual({ made: 1 });

				const second = await handle(new Request("http://localhost/"));
				expect(second.headers.get("content-type")).toBe(
					first.headers.get("content-type"),
				);
				expect(await second.json()).toEqual({ made: 1 });
				expect(made).toBe(1);
			});
		});

		describe("the sessions'", () => {
			it("keeps a session from one request to the next, for its time", async () => {
				const app = bartok()
					.use(cookie())
					.use(
						session({
							store: new RedisSessionStore({
								getClient: () => client,
								generateId: () => `${run}session:${crypto.randomUUID()}`,
								validateId: (id) => id.startsWith(`${run}session:`),
							}),
							defaultData: { visits: 0 },
							maxAge: 90,
						}),
					)
					.get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`))
					.get("/out", async (ctx) => {
						await ctx.session.destroy();
						return text("Out");
					});
				const handle = createFetchHandler(app.createHandler());

				const first = await handle(new Request("http://localhost/"));
				expect(await first.text()).toBe("Visit 1");

				const kept = first.headers
					.getSetCookie()
					.map((line) => line.split(";")[0])
					.join("; ");
				const headers = { cookie: kept };

				const second = await handle(
					new Request("http://localhost/", { headers }),
				);
				expect(await second.text()).toBe("Visit 2");

				const [key] = await look.keys(run + "session:*");
				expect(JSON.parse((await look.get(key!))!)).toEqual({ visits: 2 });
				const ttl = await look.ttl(key!);
				expect(ttl).toBeGreaterThan(80);
				expect(ttl).toBeLessThanOrEqual(90);

				await handle(new Request("http://localhost/out", { headers }));
				expect(await look.keys(run + "session:*")).toEqual([]);

				const third = await handle(
					new Request("http://localhost/", { headers }),
				);
				expect(await third.text()).toBe("Visit 1");
			});
		});
	},
);
