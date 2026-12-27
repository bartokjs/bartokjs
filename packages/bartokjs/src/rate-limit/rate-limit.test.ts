import {
	afterEach,
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	it,
	vi,
} from "vitest";
import { createFetchHandler } from "../adapter-fetch/index.ts";
import type { ProducedBy } from "../composer.ts";
import {
	bartok,
	chain,
	errorMap,
	json,
	plugin,
	text,
	type BaseContext,
} from "../index.ts";
import {
	byAddress,
	memoryRateLimitStore,
	rateLimit,
	rateLimiter,
	rateLimitOptions,
	type RateLimitState,
	type RateLimitStore,
} from "./index.ts";

beforeEach(() => {
	vi.useFakeTimers();
	// The beginning of a window of every length that the tests use.
	vi.setSystemTime(Date.UTC(2026, 0, 1));
});

afterEach(() => vi.useRealTimers());

const forward = (seconds: number) =>
	vi.setSystemTime(Date.now() + seconds * 1000);

// A client of an app, which says who it is in a header: the address that a
// server would say.
function client(app: { createHandler(options?: any): any }) {
	const reported: unknown[] = [];
	const handle = createFetchHandler(
		app.createHandler({ onUnhandledError: (e: unknown) => reported.push(e) }),
		{ remoteAddress: (request) => request.headers.get("x-address") },
	);

	const ask = async (
		path: string,
		address: string | null = "203.0.113.7",
		init: RequestInit = {},
	) => {
		const headers = new Headers(init.headers);
		if (address !== null) headers.set("x-address", address);
		const response = await handle(
			new Request("http://x" + path, { ...init, headers }),
		);
		return {
			status: response.status,
			headers: response.headers,
			text: await response.text(),
		};
	};

	const statuses = async (times: number, path: string, address?: string) => {
		const all: number[] = [];
		for (let i = 0; i < times; i++) all.push((await ask(path, address)).status);
		return all;
	};

	return { ask, statuses, reported, handle };
}

describe("rateLimit", () => {
	it("lets a client ask so often in a window, and answers what is over with a 429", async () => {
		const app = bartok()
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 3, window: 60 }))
			.get("/", () => text("ok"));
		const { ask, statuses } = client(app);

		expect(await statuses(3, "/")).toEqual([200, 200, 200]);

		const over = await ask("/");
		expect(over.status).toBe(429);
		expect(over.text).toBe("");
		// This window, and a third of the next.
		expect(over.headers.get("retry-after")).toBe("80");

		// Another client is another count.
		expect((await ask("/", "203.0.113.8")).status).toBe(200);

		forward(80);
		expect((await ask("/")).status).toBe(200);
	});

	it("gives the handlers what is left", async () => {
		const seen: (RateLimitState | undefined)[] = [];
		const app = bartok()
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 3, window: 60 }))
			.get("/", (ctx) => {
				expectTypeOf(ctx.rateLimit).toEqualTypeOf<RateLimitState | undefined>();
				seen.push(ctx.rateLimit);
				return text("ok");
			});
		const { statuses } = client(app);

		await statuses(4, "/");
		expect(seen).toEqual([
			{
				allowed: true,
				limit: 3,
				remaining: 2,
				retryAfter: 0,
				reset: 120,
				name: "",
			},
			expect.objectContaining({ remaining: 1 }),
			expect.objectContaining({ remaining: 0 }),
		]);
	});

	it("answers with what the error map says, which has its Retry-After still", async () => {
		const app = bartok()
			.use(
				errorMap({
					tooManyRequests: ({ name, limit, retryAfter }) => {
						expectTypeOf(retryAfter).toEqualTypeOf<number>();
						return json(
							{ error: "slow down", name, limit, retryAfter },
							{ status: 429 },
						);
					},
				}),
			)
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 1, window: 60 }))
			.get("/", () => text("ok"));
		const { ask } = client(app);

		await ask("/");
		const over = await ask("/");
		expect(over.status).toBe(429);
		expect(JSON.parse(over.text)).toEqual({
			error: "slow down",
			name: "",
			limit: 1,
			retryAfter: 120,
		});
		expect(over.headers.get("retry-after")).toBe("120");
	});

	it("leaves a Retry-After that the error map said", async () => {
		const app = bartok()
			.use(
				errorMap({
					tooManyRequests: () =>
						json({}, { status: 429, headers: { "retry-after": "3600" } }),
				}),
			)
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 1, window: 60 }))
			.get("/", () => text("ok"));
		const { ask } = client(app);

		await ask("/");
		expect((await ask("/")).headers.get("retry-after")).toBe("3600");
	});

	it("leaves a request synchronous that is, with a store that answers at once", () => {
		const app = bartok()
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 1, window: 60 }))
			.get("/", () => text("ok"));
		const { handle } = client(app);
		const request = () =>
			new Request("http://x/", { headers: { "x-address": "203.0.113.7" } });

		expect(handle(request())).not.toBeInstanceOf(Promise);
		const over = handle(request());
		expect(over).not.toBeInstanceOf(Promise);
		expect((over as Response).status).toBe(429);
	});

	it("waits for a store that answers later", async () => {
		const memory = memoryRateLimitStore();
		const storage: RateLimitStore = {
			hit: (key, hit) => Promise.resolve(memory.hit(key, hit)),
		};
		const app = bartok()
			.use(rateLimit({ storage, limit: 2, window: 60 }))
			.get("/", (ctx) => text(String(ctx.rateLimit?.remaining)));
		const { ask } = client(app);

		expect((await ask("/")).text).toBe("1");
		expect((await ask("/")).text).toBe("0");
		const over = await ask("/");
		expect(over.status).toBe(429);
		expect(over.headers.get("retry-after")).toBe("90");
	});

	it("does not count what no route takes, unless onNoRoute is after it", async () => {
		const limiter = () =>
			rateLimit({ storage: memoryRateLimitStore(), limit: 1, window: 60 });
		const plain = client(
			bartok()
				.use(limiter())
				.get("/", () => text("ok")),
		);
		expect(await plain.statuses(3, "/nowhere")).toEqual([404, 404, 404]);

		const all = client(
			bartok()
				.use(limiter())
				.onNoRoute()
				.get("/", () => text("ok")),
		);
		expect(await all.statuses(3, "/nowhere")).toEqual([404, 429, 429]);
	});
});

describe("who is counted", () => {
	it("is the address of the client, unless a key says otherwise", async () => {
		const app = bartok()
			.decorate("user", { id: "u1" })
			.use(
				rateLimit<BaseContext & { user: { id: string } }>({
					storage: memoryRateLimitStore(),
					limit: 1,
					window: 60,
					key: (ctx) => ctx.request.headers.get("x-api-key") ?? ctx.user.id,
				}),
			)
			.get("/", () => text("ok"));
		const { ask } = client(app);

		// Two addresses, one user.
		expect((await ask("/", "203.0.113.7")).status).toBe(200);
		expect((await ask("/", "203.0.113.8")).status).toBe(429);
		// One address, another key.
		expect(
			(await ask("/", "203.0.113.7", { headers: { "x-api-key": "k" } })).status,
		).toBe(200);
	});

	it("does not count who has no key", async () => {
		const seen: unknown[] = [];
		const app = bartok()
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 1, window: 60 }))
			.get("/", (ctx) => {
				seen.push(ctx.rateLimit);
				return text("ok");
			});
		const { statuses } = client(app);

		// A platform that says no address.
		expect(await statuses(3, "/", null as unknown as string)).toEqual([
			200, 200, 200,
		]);
		expect(seen).toEqual([undefined, undefined, undefined]);
	});

	it("counts the addresses of one IPv6 network together", async () => {
		const app = bartok()
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 1, window: 60 }))
			.get("/", () => text("ok"));
		const { ask } = client(app);

		expect((await ask("/", "2001:db8:1:2::1")).status).toBe(200);
		expect((await ask("/", "2001:db8:1:2:aaaa:bbbb:cccc:dddd")).status).toBe(
			429,
		);
		expect((await ask("/", "2001:db8:1:3::1")).status).toBe(200);
	});

	it("is said by byAddress", () => {
		const of = (remoteAddress: string | null) =>
			byAddress({ request: { remoteAddress } } as BaseContext);

		expect(of("203.0.113.7")).toBe("203.0.113.7");
		expect(of(null)).toBe(null);
		expect(of("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
		expect(of("2001:DB8:0001:0002::1")).toBe("2001:db8:1:2::/64");
		expect(of("2001:db8::1")).toBe("2001:db8:0:0::/64");
		expect(of("::1")).toBe("0:0:0:0::/64");
		expect(of("::")).toBe("0:0:0:0::/64");
		expect(of("2001:db8:1:2::")).toBe("2001:db8:1:2::/64");
		expect(of("fe80::1%en0")).toBe("fe80:0:0:0::/64");
		// An IPv4 address in the writing of IPv6, which an adapter does not
		// leave so: by itself.
		expect(of("::ffff:203.0.113.7")).toBe("::ffff:203.0.113.7");
	});

	it("has the limit that a function says for the request", async () => {
		const app = bartok()
			.use(
				rateLimit({
					storage: memoryRateLimitStore(),
					limit: (ctx) => (ctx.request.headers.has("x-paid") ? 3 : 1),
					window: 60,
					key: (ctx) =>
						(ctx.request.headers.has("x-paid") ? "paid:" : "free:") +
						byAddress(ctx),
				}),
			)
			.get("/", (ctx) => text(String(ctx.rateLimit?.limit)));
		const { ask } = client(app);

		expect((await ask("/")).text).toBe("1");
		expect((await ask("/")).status).toBe(429);
		const paid = { headers: { "x-paid": "1" } };
		expect((await ask("/", undefined, paid)).text).toBe("3");
		expect((await ask("/", undefined, paid)).status).toBe(200);
	});
});

describe("what a route says", () => {
	const make = () =>
		bartok()
			.use(rateLimit({ storage: memoryRateLimitStore(), limit: 4, window: 60 }))
			.get("/", (ctx) => text(String(ctx.rateLimit?.remaining)))
			.get("/health", rateLimitOptions(false), (ctx) =>
				text(String(ctx.rateLimit)),
			)
			.get("/export", rateLimitOptions({ cost: 3 }), () => text("ok"))
			.post(
				"/login",
				rateLimitOptions({ name: "login", limit: 2, window: 900 }),
				(ctx) => text(JSON.stringify(ctx.rateLimit)),
			)
			.post("/signup", rateLimitOptions({ name: "login" }), () => text("ok"));

	it("is no limit", async () => {
		const { ask, statuses } = client(make());
		expect(await statuses(10, "/health")).toEqual(Array(10).fill(200));
		expect((await ask("/health")).text).toBe("undefined");
		// And nothing was counted.
		expect((await ask("/")).text).toBe("3");
	});

	it("is what a request costs", async () => {
		const { ask } = client(make());
		expect((await ask("/export")).status).toBe(200);
		expect((await ask("/")).text).toBe("0");
		expect((await ask("/")).status).toBe(429);

		// What has no room is not counted, and says when it would have.
		forward(60);
		const over = await ask("/export");
		expect(over.status).toBe(429);
		// Three of four have to be forgotten: three quarters of the window.
		expect(over.headers.get("retry-after")).toBe("45");
	});

	it("is a limit of its own, counted apart under its name", async () => {
		const { ask } = client(make());
		const post = { method: "POST" };

		const first = await ask("/login", undefined, post);
		expect(JSON.parse(first.text)).toEqual({
			allowed: true,
			limit: 2,
			remaining: 1,
			retryAfter: 0,
			reset: 1800,
			name: "login",
		});
		expect((await ask("/login", undefined, post)).status).toBe(200);

		const over = await ask("/login", undefined, post);
		expect(over.status).toBe(429);
		expect(over.headers.get("retry-after")).toBe("1350");

		// The limiter's own count has none of it.
		expect((await ask("/")).text).toBe("3");

		// A route that says the name alone is counted with it, by the
		// limit and the window of the limiter.
		expect((await ask("/signup", "203.0.113.9", post)).status).toBe(200);
	});

	it("says the name of the limit to the error map", async () => {
		const app = bartok()
			.use(
				errorMap({
					tooManyRequests: ({ name, limit }) =>
						json({ name, limit }, { status: 429 }),
				}),
			)
			.use(make());
		const { ask } = client(app);
		const post = { method: "POST" };

		await ask("/login", undefined, post);
		await ask("/login", undefined, post);
		expect(JSON.parse((await ask("/login", undefined, post)).text)).toEqual({
			name: "login",
			limit: 2,
		});
	});

	it("has to be something", () => {
		expect(() => rateLimitOptions({ limit: 5 } as never)).toThrow(
			/`name` is required/,
		);
		expect(() => rateLimitOptions({ window: 5 } as never)).toThrow(
			/`name` is required/,
		);
		expect(() => rateLimitOptions({ name: "a", limit: 0 })).toThrow(/a limit/);
		expect(() => rateLimitOptions({ name: "a", window: -1 })).toThrow(
			/a window/,
		);
		expect(() => rateLimitOptions({ cost: 0 })).toThrow(/a cost/);

		// @ts-expect-error A limit of its own has a name.
		void (() => rateLimitOptions({ limit: 5 }));
	});
});

describe("two limiters", () => {
	it("count apart on one store when they have names", async () => {
		const storage = memoryRateLimitStore();
		const app = bartok()
			.use(rateLimit({ storage, limit: 5, window: 1, name: "second" }))
			.use(rateLimit({ storage, limit: 2, window: 60, name: "minute" }))
			.get("/", (ctx) => text(String(ctx.rateLimit?.name)));
		const { ask, statuses } = client(app);

		// The context has the state of the nearest.
		expect((await ask("/")).text).toBe("minute");
		expect(await statuses(2, "/")).toEqual([200, 429]);
		expect(storage.count).toBe(2);
	});
});

describe("onResponse", () => {
	it("sees every response that was counted or refused, for headers of the app's own", async () => {
		const app = bartok()
			.use(
				rateLimit({
					storage: memoryRateLimitStore(),
					limit: 2,
					window: 60,
					onResponse: (response, state) => {
						response.headers.set("x-ratelimit-limit", String(state.limit));
						response.headers.set(
							"x-ratelimit-remaining",
							String(state.remaining),
						);
					},
				}),
			)
			.get("/", () => text("ok"))
			.get("/throws", () => {
				throw new Error("boom");
			})
			.get("/free", rateLimitOptions(false), () => text("ok"));
		const { ask } = client(app);

		const first = await ask("/");
		expect(first.headers.get("x-ratelimit-limit")).toBe("2");
		expect(first.headers.get("x-ratelimit-remaining")).toBe("1");

		// A 500 was counted too.
		const broken = await ask("/throws");
		expect(broken.status).toBe(500);
		expect(broken.headers.get("x-ratelimit-remaining")).toBe("0");

		const over = await ask("/");
		expect(over.status).toBe(429);
		expect(over.headers.get("x-ratelimit-remaining")).toBe("0");
		expect(over.headers.get("retry-after")).toBe("90");

		// Not what was not counted.
		expect((await ask("/free")).headers.has("x-ratelimit-limit")).toBe(false);
	});
});

describe("a store that fails", () => {
	it.each([
		[
			"at once",
			() => {
				throw new Error("down");
			},
		],
		["later", () => Promise.reject(new Error("down"))],
	])("lets the request pass and is reported: %s", async (_, hit) => {
		const app = bartok()
			.use(rateLimit({ storage: { hit }, limit: 1, window: 60 }))
			.get("/", (ctx) => text(String(ctx.rateLimit)));
		const { ask, reported } = client(app);

		const response = await ask("/");
		expect(response.status).toBe(200);
		expect(response.text).toBe("undefined");
		expect(reported).toEqual([new Error("down")]);
	});
});

describe("a store that comes with the request", () => {
	it("is given by a function, at once or later", async () => {
		const store = memoryRateLimitStore();
		for (const storage of [() => store, () => Promise.resolve(store)]) {
			store.clear();
			const app = bartok()
				.use(rateLimit({ storage, limit: 1, window: 60 }))
				.get("/", () => text("ok"));
			expect(await client(app).statuses(2, "/")).toEqual([200, 429]);
		}
	});

	it("passes and is reported when the function fails", async () => {
		for (const storage of [
			() => {
				throw new Error("no binding");
			},
			() => Promise.reject(new Error("no binding")),
		]) {
			const app = bartok()
				.use(rateLimit({ storage, limit: 1, window: 60 }))
				.get("/", () => text("ok"));
			const { statuses, reported } = client(app);
			expect(await statuses(2, "/")).toEqual([200, 200]);
			expect(reported).toEqual([
				new Error("no binding"),
				new Error("no binding"),
			]);
		}
	});
});

describe("what it is given", () => {
	it("has to be a limit and a window", () => {
		const storage = memoryRateLimitStore();
		expect(() => rateLimit({ storage, limit: 0, window: 60 })).toThrow(
			"rateLimit: a limit must be a number above zero, not 0",
		);
		expect(() => rateLimit({ storage, limit: 5, window: NaN })).toThrow(
			"rateLimit: a window must be a number of seconds above zero, not NaN",
		);
		expect(() =>
			rateLimit({ storage, limit: 5 } as unknown as Parameters<
				typeof rateLimit
			>[0]),
		).toThrow(/a window/);
	});
});

describe("the types", () => {
	it("give a limiter that is created inside `use()` the context of that place", () => {
		const storage = memoryRateLimitStore();

		// In an app, after what adds the key.
		const app = bartok()
			.derive("client", () => "ada")
			.use(
				rateLimit({
					storage,
					limit: (ctx) => {
						expectTypeOf(ctx.client).toEqualTypeOf<string>();
						return 5;
					},
					window: 60,
					key: (ctx) => ctx.client,
				}),
			)
			.get("/", (ctx) => {
				expectTypeOf(ctx.client).toEqualTypeOf<string>();
				expectTypeOf(ctx.rateLimit).toEqualTypeOf<RateLimitState | undefined>();
				return text("ok");
			});
		void app;

		// In a plugin too.
		plugin<BaseContext & { client: string }>().use(
			rateLimit({ storage, limit: 5, window: 60, key: (ctx) => ctx.client }),
		);

		// A chain's own `use()` gives nothing, and neither does a route:
		// there the limiter says its context.
		chain<BaseContext & { client: string }>().use(
			rateLimit<BaseContext & { client: string }>({
				storage,
				limit: 5,
				window: 60,
				key: (ctx) => ctx.client,
			}),
		);
		bartok()
			.derive("client", () => "ada")
			.get(
				"/",
				rateLimit<BaseContext & { client: string }>({
					storage,
					limit: 5,
					window: 60,
					key: (ctx) => ctx.client,
				}),
				(ctx) => {
					expectTypeOf(ctx.rateLimit).toEqualTypeOf<
						RateLimitState | undefined
					>();
					return text("ok");
				},
			);

		// Before the key is there, the callback does not have it.
		bartok().use(
			rateLimit({
				storage,
				limit: 5,
				window: 60,
				// @ts-expect-error: nothing provides `client`
				key: (ctx) => ctx.client,
			}),
		);

		// A context that is written is held to, in the call too, and a
		// limiter that is created elsewhere still says its own.
		bartok().use(
			// @ts-expect-error: nothing provides `client`
			rateLimit<BaseContext & { client: string }>({
				storage,
				limit: 5,
				window: 60,
				key: (ctx) => ctx.client,
			}),
		);
		const elsewhere = rateLimit<BaseContext & { client: string }>({
			storage,
			limit: 5,
			window: 60,
			key: (ctx) => ctx.client,
		});
		bartok()
			.derive("client", () => "ada")
			.use(elsewhere);
		// @ts-expect-error: nothing provides `client`
		bartok().use(elsewhere);
	});

	it("add the failure to the responses of the routes, as the error map makes it", () => {
		const storage = memoryRateLimitStore();
		const plain = chain()
			.use(rateLimit({ storage, limit: 1, window: 60 }))
			.createHandler(() => text("ok"));
		void plain;
		type Plain = ProducedBy<typeof plain>;
		// And nothing else: not every response that there is.
		expectTypeOf<Plain["status"]>().toEqualTypeOf<200 | 429>();
		expectTypeOf<
			Extract<Plain, { status: 429 }>["error"]
		>().toEqualTypeOf<"tooManyRequests">();

		const mapped = chain()
			.use(
				errorMap({
					tooManyRequests: () => json({ slow: true }, { status: 429 }),
				}),
			)
			.use(rateLimit({ storage, limit: 1, window: 60 }))
			.createHandler(() => text("ok"));
		void mapped;
		type Mapped = ProducedBy<typeof mapped>;
		expectTypeOf<Mapped["status"]>().toEqualTypeOf<200 | 429>();
		expectTypeOf<
			Extract<Mapped, { status: 429 }>["typedBody"]
		>().toEqualTypeOf<{ slow: boolean }>();
	});

	it("ask for what the key and the limit need of the context", () => {
		const storage = memoryRateLimitStore();
		const limiter = rateLimit<BaseContext & { user: { id: string } }>({
			storage,
			limit: 1,
			window: 60,
			key: (ctx) => ctx.user.id,
		});

		void (() => bartok().decorate("user", { id: "u" }).use(limiter));
		// @ts-expect-error There is no user in this context.
		void (() => bartok().use(limiter));
	});
});

describe("rateLimiter", () => {
	it("counts by hand, and looks without counting", async () => {
		const storage = memoryRateLimitStore();
		const failed = rateLimiter({ storage, limit: 2, window: 900 });

		expect(await failed.check("a@example.com")).toEqual({
			allowed: true,
			limit: 2,
			remaining: 2,
			retryAfter: 0,
			reset: 0,
			name: "",
		});

		expect((await failed.hit("a@example.com")).remaining).toBe(1);
		expect((await failed.hit("a@example.com")).remaining).toBe(0);
		expect((await failed.check("a@example.com")).allowed).toBe(false);
		expect((await failed.hit("a@example.com")).allowed).toBe(false);
		expect((await failed.check("b@example.com")).allowed).toBe(true);

		await failed.reset("a@example.com");
		expect((await failed.check("a@example.com")).remaining).toBe(2);
	});

	it("counts a cost", async () => {
		const tokens = rateLimiter({
			storage: memoryRateLimitStore(),
			limit: 1000,
			window: 60,
		});
		expect((await tokens.hit("u1", 400)).remaining).toBe(600);
		expect((await tokens.hit("u1", 700)).allowed).toBe(false);
		expect(() => tokens.hit("u1", -1)).toThrow(/a cost/);
	});

	it("has its name before its keys, so two on one store count apart", async () => {
		const storage = memoryRateLimitStore();
		const logins = rateLimiter({
			storage,
			limit: 1,
			window: 60,
			name: "login",
		});
		const mails = rateLimiter({ storage, limit: 1, window: 60, name: "mail" });

		expect((await logins.hit("a")).allowed).toBe(true);
		expect((await mails.hit("a")).allowed).toBe(true);
		expect((await logins.hit("a")).name).toBe("login");
		expect(storage.count).toBe(2);
	});

	it("throws what the store throws", async () => {
		const limiter = rateLimiter({
			storage: { hit: () => Promise.reject(new Error("down")) },
			limit: 1,
			window: 60,
		});
		await expect(limiter.hit("a")).rejects.toThrow("down");
	});

	it("has to be given a limit and a window", () => {
		const storage = memoryRateLimitStore();
		expect(() => rateLimiter({ storage, limit: -1, window: 60 })).toThrow(
			"rateLimiter: a limit must be a number above zero, not -1",
		);
		expect(() => rateLimiter({ storage, limit: 1, window: 0 })).toThrow(
			/a window/,
		);
	});
});
