import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { createFetchHandler } from "../adapter-fetch/fetch-handler.ts";
import { cookie } from "../cookie.ts";
import { bartok } from "../http.ts";
import type { BaseContext } from "../request.ts";
import { empty, json, text } from "../response.ts";
import {
	EncryptedCookieStore,
	SignedCookieStore,
	SimpleCookieStore,
} from "./cookie-stores.ts";
import { KvSessionStore } from "./kv-store.ts";
import { UnsafeMemorySessionStore } from "./memory-store.ts";
import {
	session,
	type Session,
	type SessionOptions,
	type SessionStore,
} from "./session.ts";

interface Data {
	visits: number;
	user?: string;
}

// An app with a session, and what its store was asked to do.
function appWith(
	store: SessionStore,
	options: Partial<SessionOptions<Data>> = {},
) {
	const asked: string[] = [];
	const watched: SessionStore = {
		load(id, ctx) {
			asked.push("load");
			return store.load(id, ctx);
		},
		save(id, data, maxAge, ctx) {
			asked.push(id === null ? "save as new" : "save");
			return store.save(id, data, maxAge, ctx);
		},
		destroy(id, ctx) {
			asked.push("destroy");
			return store.destroy(id, ctx);
		},
	};

	const app = bartok()
		.use(cookie())
		.use(
			session<Data>({
				store: watched,
				defaultData: { visits: 0 },
				maxAge: 600,
				...options,
			}),
		)
		.get("/", (ctx) => text(String(++ctx.session.data.visits)))
		.get("/peek", (ctx) =>
			json({ data: ctx.session.data, fresh: ctx.session.isFresh }),
		)
		.post("/login", (ctx) => {
			ctx.session.data = { ...ctx.session.data, user: "ada" };
			ctx.session.regenerate();
			return empty();
		})
		.post("/logout", (ctx) => {
			ctx.session.destroy();
			return empty();
		})
		.get("/stream", (ctx) => {
			ctx.session.data.visits += 10;
			return new Response("a stream");
		})
		.get("/throws", (ctx) => {
			ctx.session.data.visits += 100;
			throw new Error("on purpose");
		});

	const handle = createFetchHandler(
		app.createHandler({ onUnhandledError: () => {} }),
	);

	return { client: browser(handle), handle, asked };
}

// A client that keeps the cookies that it is given, as a browser does.
function browser(handle: (request: Request) => Response | Promise<Response>) {
	const jar = new Map<string, string>();
	const set: string[] = [];

	return {
		jar,
		/** The `Set-Cookie` headers of the last response. */
		set,
		async send(path: string, method = "GET"): Promise<Response> {
			const response = await handle(
				new Request(`http://localhost${path}`, {
					method,
					headers: {
						cookie: [...jar]
							.map(([name, value]) => `${name}=${value}`)
							.join("; "),
					},
				}),
			);

			set.length = 0;
			for (const header of response.headers.getSetCookie()) {
				set.push(header);
				const [pair] = header.split(";") as [string];
				const name = pair.slice(0, pair.indexOf("="));
				if (/;\s*max-age=0/i.test(header)) jar.delete(name);
				else jar.set(name, pair.slice(name.length + 1));
			}

			return response;
		},
	};
}

class MemoryKv {
	values = new Map<string, string>();
	get = (key: string) => this.values.get(key) ?? null;
	put = (key: string, value: string) => void this.values.set(key, value);
	delete = (key: string) => void this.values.delete(key);
}

const stores: {
	name: string;
	make: () => SessionStore | Promise<SessionStore>;
}[] = [
	{ name: "SimpleCookieStore", make: () => new SimpleCookieStore() },
	{
		name: "SignedCookieStore",
		make: async () =>
			new SignedCookieStore([await SignedCookieStore.generateKey()]),
	},
	{
		name: "EncryptedCookieStore",
		make: async () =>
			new EncryptedCookieStore([await EncryptedCookieStore.generateKey()]),
	},
	{
		name: "UnsafeMemorySessionStore",
		make: () => new UnsafeMemorySessionStore(),
	},
	{
		name: "KvSessionStore",
		make: () => {
			const kv = new MemoryKv();
			return new KvSessionStore({ getStore: () => kv });
		},
	},
];

afterEach(() => {
	vi.useRealTimers();
});

describe.each(stores)("a session in a $name", ({ make }) => {
	test("keeps its data from one request to the next", async () => {
		const { client } = appWith(await make());

		expect(await (await client.send("/")).text()).toBe("1");
		expect(await (await client.send("/")).text()).toBe("2");
		expect(await (await client.send("/")).text()).toBe("3");
		expect(await (await client.send("/peek")).json()).toEqual({
			data: { visits: 3 },
			fresh: false,
		});
	});

	test("is each client's own", async () => {
		const { handle } = appWith(await make());
		const one = browser(handle);
		const other = browser(handle);

		await one.send("/");
		await one.send("/");
		expect(await (await other.send("/")).text()).toBe("1");
		expect(await (await one.send("/")).text()).toBe("3");
	});

	test("is forgotten when it is destroyed, and its cookie is deleted", async () => {
		const { client } = appWith(await make());

		await client.send("/");
		expect(client.jar.has("session")).toBe(true);

		await client.send("/logout", "POST");
		expect(client.set).toHaveLength(1);
		expect(client.set[0]).toMatch(/^session=;.*Max-Age=0/i);
		expect(client.jar.has("session")).toBe(false);
		expect(await (await client.send("/peek")).json()).toEqual({
			data: { visits: 0 },
			fresh: true,
		});
	});

	test("keeps its data when it is regenerated, under another cookie", async () => {
		const { client } = appWith(await make());

		await client.send("/");
		const before = client.jar.get("session");
		await client.send("/login", "POST");

		expect(client.jar.get("session")).not.toBe(before);
		expect(await (await client.send("/peek")).json()).toEqual({
			data: { visits: 1, user: "ada" },
			fresh: false,
		});
	});

	test("is over when its time is, for the store and for the browser", async () => {
		vi.useFakeTimers();
		const { client } = appWith(await make(), { maxAge: 600 });

		await client.send("/");
		expect(client.set[0]).toMatch(/;\s*Max-Age=600(;|$)/i);

		vi.advanceTimersByTime(599_000);
		expect(await (await client.send("/peek")).json()).toMatchObject({
			fresh: false,
		});
	});
});

describe("a session", () => {
	test("that nothing was put in is not saved, and sets no cookie", async () => {
		const { client, asked } = appWith(new UnsafeMemorySessionStore());

		const response = await client.send("/peek");

		expect(await response.json()).toEqual({ data: { visits: 0 }, fresh: true });
		expect(client.set).toEqual([]);
		expect(asked).toEqual([]);
	});

	test("is saved when its data changed, and not when it did not", async () => {
		const { client, asked } = appWith(new UnsafeMemorySessionStore());

		await client.send("/");
		expect(asked).toEqual(["save as new"]);

		asked.length = 0;
		await client.send("/peek");
		expect(asked).toEqual(["load"]);
		expect(client.set).toEqual([]);

		asked.length = 0;
		await client.send("/");
		expect(asked).toEqual(["load", "save"]);
	});

	test("a request without the cookie is answered without waiting for anything", async () => {
		const { handle } = appWith(new UnsafeMemorySessionStore());

		expect(handle(new Request("http://localhost/peek"))).toBeInstanceOf(
			Response,
		);
	});

	test("what the old id kept is gone when the session is regenerated", async () => {
		const store = new UnsafeMemorySessionStore();
		const { client, asked } = appWith(store);

		await client.send("/");
		const old = client.jar.get("session")!;
		asked.length = 0;
		await client.send("/login", "POST");

		expect(asked).toEqual(["load", "save as new", "destroy"]);
		expect(store.load(old)).toBeNull();
		expect(store.load(client.jar.get("session")!)).toEqual({
			visits: 1,
			user: "ada",
		});
	});

	test("a cookie that the store does not know is a fresh session, and is taken back when that is destroyed", async () => {
		const { client, asked } = appWith(new UnsafeMemorySessionStore());
		client.jar.set("session", "made-up");

		expect(await (await client.send("/peek")).json()).toEqual({
			data: { visits: 0 },
			fresh: true,
		});
		expect(client.set).toEqual([]);

		// What is saved for it is saved under an id of the store's own.
		asked.length = 0;
		await client.send("/");
		expect(asked).toEqual(["load", "save as new"]);
		expect(client.jar.get("session")).not.toBe("made-up");

		client.jar.set("session", "made-up");
		asked.length = 0;
		await client.send("/logout", "POST");
		expect(asked).toEqual(["load"]);
		expect(client.jar.has("session")).toBe(false);
	});

	test("destroying a session that never was does nothing", async () => {
		const { client, asked } = appWith(new UnsafeMemorySessionStore());

		await client.send("/logout", "POST");

		expect(asked).toEqual([]);
		expect(client.set).toEqual([]);
	});

	test("a signed cookie that was changed is a fresh session", async () => {
		const { client } = appWith(
			new SignedCookieStore([await SignedCookieStore.generateKey()]),
		);

		await client.send("/");
		await client.send("/");
		const signed = decodeURIComponent(client.jar.get("session")!);
		const changed = signed.replace('"visits":2', '"visits":9');
		expect(changed).not.toBe(signed);
		client.jar.set("session", encodeURIComponent(changed));

		expect(await (await client.send("/peek")).json()).toEqual({
			data: { visits: 0 },
			fresh: true,
		});
	});

	test("is over when its time is", async () => {
		vi.useFakeTimers();
		const { client } = appWith(new UnsafeMemorySessionStore(), { maxAge: 60 });

		await client.send("/");
		vi.advanceTimersByTime(59_000);
		expect(await (await client.send("/peek")).json()).toMatchObject({
			fresh: false,
		});

		// Looking at it did not make it last longer: it was not saved.
		vi.advanceTimersByTime(2000);
		expect(await (await client.send("/peek")).json()).toMatchObject({
			fresh: true,
		});
	});

	test("is saved for a response that is not Bartok's own, and for an error", async () => {
		const { client } = appWith(new UnsafeMemorySessionStore());

		await client.send("/stream");
		expect((await (await client.send("/peek")).json()) as object).toMatchObject(
			{
				data: { visits: 10 },
			},
		);

		const failed = await client.send("/throws");
		expect(failed.status).toBe(500);
		expect((await (await client.send("/peek")).json()) as object).toMatchObject(
			{
				data: { visits: 110 },
			},
		);
	});

	test("the default is copied for each session", async () => {
		const defaultData = { visits: 0 };
		const { handle } = appWith(new UnsafeMemorySessionStore(), { defaultData });

		await browser(handle).send("/");
		await browser(handle).send("/");

		expect(defaultData).toEqual({ visits: 0 });
	});

	test("a default from a function is saved though nothing changed it", async () => {
		let made = 0;
		const { client, asked } = appWith(new UnsafeMemorySessionStore(), {
			defaultData: async (ctx: BaseContext) => {
				await Promise.resolve();
				return { visits: ctx.request.path.length + made++ * 100 };
			},
		});

		expect(await (await client.send("/peek")).json()).toEqual({
			data: { visits: 5 },
			fresh: true,
		});
		expect(asked).toEqual(["save as new"]);
		expect(await (await client.send("/peek")).json()).toEqual({
			data: { visits: 5 },
			fresh: false,
		});
		expect(made).toBe(1);
	});

	test("the name and the attributes of its cookie can be said", async () => {
		const { client } = appWith(new UnsafeMemorySessionStore(), {
			cookieName: "__Host-sid",
			cookieAttributes: { sameSite: "strict" },
			maxAge: 3600,
		});

		await client.send("/");

		expect(client.set).toHaveLength(1);
		expect(client.set[0]).toMatch(/^__Host-sid=session%3A|^__Host-sid=/);
		expect(client.set[0]).toMatch(/;\s*Max-Age=3600/i);
		expect(client.set[0]).toMatch(/;\s*SameSite=Strict/i);
		expect(client.set[0]).toMatch(/;\s*HttpOnly/i);
		expect(client.set[0]).toMatch(/;\s*Secure/i);

		await client.send("/logout", "POST");
		expect(client.set[0]).toMatch(/^__Host-sid=;.*Max-Age=0/i);
	});

	test("a hash of the program's own says whether the data changed", async () => {
		const { client, asked } = appWith(new UnsafeMemorySessionStore(), {
			// Visits do not count: the user alone does.
			hash: (data) => Promise.resolve(data.user),
		});

		await client.send("/");
		expect(asked).toEqual([]);
		await client.send("/login", "POST");
		expect(asked).toEqual(["save as new"]);
	});

	test("a `maxAge` that is no time is refused when the plugin is made", () => {
		for (const maxAge of [0, -1, 1.5, NaN]) {
			expect(() =>
				session({
					store: new UnsafeMemorySessionStore(),
					defaultData: {},
					maxAge,
				}),
			).toThrow(TypeError);
		}
	});

	test("has the type of its default, and needs the cookie jar before it", () => {
		const store = new UnsafeMemorySessionStore();

		bartok()
			.use(cookie())
			.use(
				session({ store, defaultData: { theme: "dark" as "dark" | "light" } }),
			)
			.get("/", (ctx) => {
				expectTypeOf(ctx.session).toEqualTypeOf<
					Session<{ theme: "dark" | "light" }>
				>();
				return empty();
			});

		bartok()
			// @ts-expect-error There is no cookie jar for it.
			.use(session({ store, defaultData: {} }));
	});

	test("a store that reads the context says what it needs, and the app has to have it", async () => {
		interface Env {
			SESSIONS: MemoryKv;
		}
		const env: Env = { SESSIONS: new MemoryKv() };
		const store = new KvSessionStore<BaseContext & { env: Env }>({
			getStore: (ctx) => ctx.env.SESSIONS,
		});

		const app = bartok()
			.decorate("env", env)
			.use(cookie())
			.use(session({ store, defaultData: { visits: 0 } }))
			.get("/", (ctx) => {
				expectTypeOf(ctx.session).toEqualTypeOf<Session<{ visits: number }>>();
				return text(String(++ctx.session.data.visits));
			});
		const fetch = createFetchHandler(app.createHandler());

		const first = await fetch(new Request("http://localhost/"));
		expect(await first.text()).toBe("1");
		expect(env.SESSIONS.values.size).toBe(1);
		const second = await fetch(
			new Request("http://localhost/", {
				headers: { cookie: first.headers.getSetCookie()[0]!.split(";")[0]! },
			}),
		);
		expect(await second.text()).toBe("2");

		// The same with the type of the function's parameter.
		const written = new KvSessionStore({
			getStore: (ctx: BaseContext & { env: Env }) => ctx.env.SESSIONS,
		});
		void bartok()
			.decorate("env", env)
			.use(cookie())
			.use(session({ store: written, defaultData: {} }));

		void (() =>
			bartok()
				.use(cookie())
				// @ts-expect-error There is no env in this context.
				.use(session({ store, defaultData: {} })));
		void (() =>
			bartok()
				.use(cookie())
				// @ts-expect-error Nor in this one.
				.use(session({ store: written, defaultData: {} })));
	});
});
