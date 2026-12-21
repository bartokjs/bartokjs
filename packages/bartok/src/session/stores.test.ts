import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { BaseContext } from "../request.ts";
import {
	EncryptedCookieStore,
	SignedCookieStore,
	SimpleCookieStore,
} from "./cookie-stores.ts";
import { KvSessionStore, type KvNamespace } from "./kv-store.ts";
import { UnsafeMemorySessionStore } from "./memory-store.ts";
import { RedisSessionStore, type RedisClient } from "./redis-store.ts";
import type { SessionStore } from "./session.ts";

// No store here looks at the context.
const ctx = null as unknown as BaseContext;

// What keeps values for a time, as Redis and KV do.
class Kept {
	values = new Map<string, { value: string; expires: number }>();
	calls: string[] = [];

	read(key: string): string | null {
		this.calls.push(`get ${key}`);
		const kept = this.values.get(key);
		return kept && kept.expires > Date.now() ? kept.value : null;
	}

	write(key: string, value: string, seconds: number): void {
		this.calls.push(`set ${key} for ${seconds}`);
		this.values.set(key, { value, expires: Date.now() + seconds * 1000 });
	}

	remove(key: string): void {
		this.calls.push(`delete ${key}`);
		this.values.delete(key);
	}
}

// A client as `ioredis` is one, and one as `redis` is.
const ioredis = new Kept();
const ioredisClient: RedisClient = {
	get: (key) => Promise.resolve(ioredis.read(key)),
	setex: (key, seconds, value) =>
		Promise.resolve(ioredis.write(key, value, seconds)),
	del: (key) => Promise.resolve(ioredis.remove(key)),
};
const nodeRedis = new Kept();
const nodeRedisClient: RedisClient = {
	get: (key) => Promise.resolve(nodeRedis.read(key)),
	setEx: (key, seconds, value) =>
		Promise.resolve(nodeRedis.write(key, value, seconds)),
	del: (key) => Promise.resolve(nodeRedis.remove(key)),
};
const kv = new Kept();
const kvNamespace: KvNamespace = {
	get: (key) => Promise.resolve(kv.read(key)),
	put: (key, value, options) =>
		Promise.resolve(kv.write(key, value, options.expirationTtl)),
	delete: (key) => Promise.resolve(kv.remove(key)),
};

const stores: {
	name: string;
	store: SessionStore;
	forgets?: boolean;
	destroys?: boolean;
	kept?: Kept;
}[] = [
	{ name: "SimpleCookieStore", store: new SimpleCookieStore() },
	{
		name: "SignedCookieStore",
		store: new SignedCookieStore([await SignedCookieStore.generateKey()]),
		forgets: true,
	},
	{
		name: "EncryptedCookieStore",
		store: new EncryptedCookieStore([await EncryptedCookieStore.generateKey()]),
		forgets: true,
	},
	{
		name: "UnsafeMemorySessionStore",
		store: new UnsafeMemorySessionStore(),
		forgets: true,
		destroys: true,
	},
	{
		name: "RedisSessionStore with a client like ioredis",
		store: new RedisSessionStore({ getClient: () => ioredisClient }),
		forgets: true,
		destroys: true,
		kept: ioredis,
	},
	{
		name: "RedisSessionStore with a client like node-redis",
		store: new RedisSessionStore({ getClient: () => nodeRedisClient }),
		forgets: true,
		destroys: true,
		kept: nodeRedis,
	},
	{
		name: "KvSessionStore",
		store: new KvSessionStore({ getStore: () => kvNamespace }),
		forgets: true,
		destroys: true,
		kept: kv,
	},
];

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe.each(stores)("$name", ({ store, forgets, destroys, kept }) => {
	const data = { user: "ada", roles: ["admin"], n: 1 };

	test("gives back what it saved", async () => {
		const id = await store.save(null, data, 60_000, ctx);

		expect(typeof id).toBe("string");
		expect(await store.load(id, ctx)).toEqual(data);
	});

	test("saves again under the id that it gave, or gives another that is good", async () => {
		const id = await store.save(null, data, 60_000, ctx);
		const again = await store.save(id, { ...data, n: 2 }, 60_000, ctx);

		expect(await store.load(again, ctx)).toEqual({ ...data, n: 2 });
		if (destroys) expect(again).toBe(id);
	});

	test("gives nothing for what it never saved", async () => {
		for (const id of ["", "nothing", "session:nothing", "{", "a.b.c"]) {
			expect(await store.load(id, ctx)).toBeNull();
		}
	});

	test.skipIf(!forgets)("forgets when the time is over", async () => {
		const id = await store.save(null, data, 60_000, ctx);

		vi.advanceTimersByTime(50_000);
		expect(await store.load(id, ctx)).toEqual(data);
		vi.advanceTimersByTime(15_000);
		expect(await store.load(id, ctx)).toBeNull();
	});

	test.skipIf(!destroys)("forgets what is destroyed", async () => {
		const id = await store.save(null, data, 60_000, ctx);
		await store.destroy(id, ctx);

		expect(await store.load(id, ctx)).toBeNull();
	});

	test.skipIf(!destroys)("gives each session an id of its own", async () => {
		const first = await store.save(null, data, 60_000, ctx);
		const second = await store.save(null, data, 60_000, ctx);

		expect(first).not.toBe(second);
	});

	test.skipIf(!kept)(
		"does not ask for a key that is none of its own",
		async () => {
			kept!.values.set("users:1", { value: '"a secret"', expires: Infinity });
			kept!.calls.length = 0;

			expect(await store.load("users:1", ctx)).toBeNull();
			await store.destroy("users:1", ctx);
			// Saved under a new id, and not over the other key.
			const id = await store.save("users:1", data, 60_000, ctx);

			expect(id).toMatch(/^session:/);
			expect(kept!.values.get("users:1")!.value).toBe('"a secret"');
			expect(kept!.calls).toEqual([`set ${id} for 60`]);
		},
	);
});

describe("the stores that keep a session somewhere else", () => {
	test("KV is told 60 seconds at least, and whole seconds", async () => {
		const store = new KvSessionStore({ getStore: () => kvNamespace });
		kv.calls.length = 0;

		const short = await store.save(null, {}, 5000, ctx);
		const odd = await store.save(null, {}, 90_500, ctx);

		expect(kv.calls).toEqual([`set ${short} for 60`, `set ${odd} for 91`]);
	});

	test("Redis is told whole seconds, and one at least", async () => {
		const store = new RedisSessionStore({ getClient: () => ioredisClient });
		ioredis.calls.length = 0;

		const short = await store.save(null, {}, 10, ctx);
		const odd = await store.save(null, {}, 90_500, ctx);

		expect(ioredis.calls).toEqual([`set ${short} for 1`, `set ${odd} for 91`]);
	});

	test("the client and the namespace are asked for with the context", async () => {
		const given = { request: {} } as BaseContext;
		const seen: unknown[] = [];
		const redis = new RedisSessionStore({
			getClient(ctx) {
				seen.push(ctx);
				return ioredisClient;
			},
		});
		const kvStore = new KvSessionStore({
			getStore(ctx) {
				seen.push(ctx);
				return Promise.resolve(kvNamespace);
			},
		});

		await redis.load(await redis.save(null, {}, 1000, given), given);
		await kvStore.load(await kvStore.save(null, {}, 1000, given), given);

		expect(seen).toEqual([given, given, given, given]);
	});

	test("ids and the way of writing can be the program's own", async () => {
		let next = 0;
		const store = new RedisSessionStore({
			getClient: () => ioredisClient,
			generateId: () => `s${++next}`,
			validateId: (id) => /^s\d+$/.test(id),
			serialization: {
				stringify: (data) => `v1:${JSON.stringify(data)}`,
				parse: (text) => JSON.parse(text.slice(3)) as unknown,
			},
		});

		const id = await store.save(null, { a: 1 }, 1000, ctx);

		expect(id).toBe("s1");
		expect(ioredis.values.get("s1")!.value).toBe('v1:{"a":1}');
		expect(await store.load("s1", ctx)).toEqual({ a: 1 });
		expect(await store.load("session:x", ctx)).toBeNull();
	});
});

describe("the stores that keep a session in its cookie", () => {
	test("a plain one can be read and changed by whoever has it", async () => {
		const store = new SimpleCookieStore();
		const id = store.save(null, { theme: "dark" });

		expect(id).toBe('{"theme":"dark"}');
		expect(store.load('{"theme":"light"}')).toEqual({ theme: "light" });
	});

	test("a `parse` that throws gives nothing", () => {
		const store = new SimpleCookieStore({
			parse(text) {
				const data = JSON.parse(text) as { theme?: unknown };
				if (data.theme !== "dark" && data.theme !== "light") {
					throw new Error("No such theme");
				}
				return data;
			},
		});

		expect(store.load('{"theme":"dark"}')).toEqual({ theme: "dark" });
		expect(store.load('{"theme":"<script>"}')).toBeNull();
	});

	test("a signed one can be read, and is nothing once it was changed", async () => {
		const store = new SignedCookieStore(
			await SignedCookieStore.generateKeysFromSecrets([
				"a secret for tests, of 32 or more",
			]),
		);
		const id = await store.save(null, { user: "ada" }, 60_000);

		expect(id).toContain('{"user":"ada"}');
		expect(await store.load(id.replace("ada", "bob"))).toBeNull();
	});

	test("a secret that is short, or missing, is refused", async () => {
		await expect(
			SignedCookieStore.generateKeysFromSecrets(["short"]),
		).rejects.toThrow(
			new TypeError(
				"SignedCookieStore.generateKeysFromSecrets: a secret is at least 32 characters long, and this one has 5. A short one can be found by trying, and whoever has it can sign a session of their own. `openssl rand -base64 32` prints one that is long enough.",
			),
		);
		// One of two is enough, and so is a variable of the environment that
		// is not there.
		await expect(
			SignedCookieStore.generateKeysFromSecrets([
				"a".repeat(32),
				"b".repeat(31),
			]),
		).rejects.toThrow("this one has 31");
		await expect(
			SignedCookieStore.generateKeysFromSecrets([
				process.env.NO_SUCH_SECRET_OF_THE_TESTS!,
			]),
		).rejects.toThrow("this one is undefined");
		await expect(
			SignedCookieStore.generateKeysFromSecrets(["a".repeat(32)]),
		).resolves.toHaveLength(1);
	});

	test("an encrypted one cannot be read", async () => {
		const store = new EncryptedCookieStore([
			await EncryptedCookieStore.generateKey(),
		]);
		const id = await store.save(null, { user: "ada" }, 60_000);

		expect(id).not.toContain("ada");
		expect(await store.load(id)).toEqual({ user: "ada" });
	});

	test("a new key is put first, and the old ones still read", async () => {
		const older = await SignedCookieStore.generateKey();
		const newer = await SignedCookieStore.generateKey();
		const before = new SignedCookieStore([older]);
		const after = new SignedCookieStore([newer, older]);

		const old = await before.save(null, { n: 1 }, 60_000);
		expect(await after.load(old)).toEqual({ n: 1 });
		// And what is signed now is signed with the new one.
		expect(
			await before.load(await after.save(null, { n: 2 }, 60_000)),
		).toBeNull();

		const secret = await EncryptedCookieStore.generateKey();
		const fresh = await EncryptedCookieStore.generateKey();
		const sealed = await new EncryptedCookieStore([secret]).save(
			null,
			{ n: 1 },
			60_000,
		);
		expect(
			await new EncryptedCookieStore([fresh, secret]).load(sealed),
		).toEqual({ n: 1 });
	});

	test("keys are kept as text and read again", async () => {
		const signing = await SignedCookieStore.exportKey(
			await SignedCookieStore.generateKey(),
		);
		const encrypting = await EncryptedCookieStore.exportKey(
			await EncryptedCookieStore.generateKey(),
		);

		const signed = () =>
			SignedCookieStore.generateKeysFromBase64([signing]).then(
				(keys) => new SignedCookieStore(keys),
			);
		const encrypted = () =>
			EncryptedCookieStore.generateKeysFromBase64([encrypting]).then(
				(keys) => new EncryptedCookieStore(keys),
			);

		// As two processes with the same keys would.
		expect(
			await (await signed()).load(await (await signed()).save(null, 1, 1000)),
		).toBe(1);
		expect(
			await (
				await encrypted()
			).load(await (await encrypted()).save(null, 1, 1000)),
		).toBe(1);
	});
});
