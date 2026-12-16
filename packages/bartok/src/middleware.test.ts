import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, expectTypeOf, it } from "vitest";
import { createFetchHandler } from "./adapter-fetch/index.ts";
import type { ProducedBy } from "./composer.ts";
import {
	bartok,
	compose,
	DECLINED,
	fail,
	json,
	NO_MATCH,
	plugin,
	text,
	type Next,
} from "./index.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function client(app: { createHandler(options?: any): any }) {
	const reported: unknown[] = [];
	const handle = createFetchHandler(
		app.createHandler({
			onUnhandledError: (e: unknown) => reported.push(e),
		}),
	);
	const get = async (path: string, headers?: Record<string, string>) => {
		const response = await handle(new Request("http://x" + path, { headers }));
		return {
			status: response.status,
			headers: response.headers,
			body: await response.text(),
		};
	};
	return { get, reported };
}

describe("the order", () => {
	it("is that of a hook on the way in, and of an afterSerialization", async () => {
		const log: string[] = [];
		const app = bartok()
			.afterSerialization(() => void log.push("afterSerialization before"))
			.afterHandler(() => void log.push("afterHandler before"))
			.onCleanup(() => void log.push("cleanup before"))
			.use(async (_ctx, next) => {
				log.push("around in");
				const response = await next();
				log.push(`around back ${response.status}`);
				return response;
			})
			.beforeHandler(() => void log.push("beforeHandler after"))
			.afterHandler(() => void log.push("afterHandler after"))
			.afterSerialization(() => void log.push("afterSerialization after"))
			.onCleanup(() => void log.push("cleanup after"))
			.get("/", () => {
				log.push("handler");
				return text("ok");
			});

		const { get } = client(app);
		expect((await get("/")).body).toBe("ok");
		expect(log).toEqual([
			"around in",
			"beforeHandler after",
			"handler",
			"afterHandler after",
			"afterHandler before",
			"afterSerialization after",
			"around back 200",
			"afterSerialization before",
			"cleanup after",
			"cleanup before",
		]);
	});

	it("stays synchronous when everything in it is", () => {
		const app = bartok()
			.use((_ctx, next) => next())
			.get("/", () => text("ok"));
		const handler = app.createHandler();
		const handle = createFetchHandler(handler);
		const result = handle(new Request("http://x/"));
		expect(result).not.toBeInstanceOf(Promise);
	});

	it("nests", async () => {
		const log: string[] = [];
		const app = bartok()
			.use(async (_ctx, next) => {
				log.push("a in");
				const r = await next();
				log.push("a back");
				return r;
			})
			.afterSerialization(() => void log.push("between"))
			.use(async (_ctx, next) => {
				log.push("b in");
				const r = await next();
				log.push("b back");
				return r;
			})
			.get("/", () => text("ok"));
		await client(app).get("/");
		expect(log).toEqual(["a in", "b in", "b back", "between", "a back"]);
	});
});

describe("the rule that afterSerialization sees everything", () => {
	it("holds for an error that a hook before the middleware answers", async () => {
		const seen: number[] = [];
		const app = bartok()
			.onError(() => json({ error: "mapped" }, { status: 418 }))
			.use(async (_ctx, next) => {
				const response = await next();
				seen.push(response.status);
				return response;
			})
			.afterSerialization((response) => {
				response.headers.set("x-frame-options", "DENY");
			})
			.get("/", () => {
				throw new Error("boom");
			});

		const { get, reported } = client(app);
		const answer = await get("/");
		expect(answer.status).toBe(418);
		expect(answer.headers.get("x-frame-options")).toBe("DENY");
		expect(seen).toEqual([418]);
		expect(reported).toEqual([]);
	});

	it("gives next() the 500 of an error that nobody answers, and does not reject", async () => {
		const seen: number[] = [];
		const app = bartok()
			.use(async (_ctx, next) => {
				const response = await next();
				seen.push(response.status);
				return response;
			})
			.get("/", () => {
				throw new Error("boom");
			});
		const { get, reported } = client(app);
		expect((await get("/")).status).toBe(500);
		expect(seen).toEqual([500]);
		expect(reported).toHaveLength(1);
	});
});

describe("what the function may do", () => {
	it("answers without next(), as a beforeHandler does", async () => {
		const log: string[] = [];
		const app = bartok()
			.afterHandler(() => void log.push("afterHandler before"))
			.use(() => text("no", { status: 403 }))
			.get("/", () => {
				log.push("handler");
				return text("ok");
			});
		const answer = await client(app).get("/");
		expect(answer.status).toBe(403);
		expect(log).toEqual(["afterHandler before"]);
	});

	it("returns another response, which the hooks before it see", async () => {
		const app = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-seen", String(response.status));
			})
			.use(async (ctx, next) => {
				await next();
				return fail(ctx, "replaced", 409);
			})
			.get("/", () => text("ok"));
		const answer = await client(app).get("/");
		expect(answer.status).toBe(409);
		expect(answer.headers.get("x-seen")).toBe("409");
	});

	it("throws before next(): the onError hooks before it are asked", async () => {
		const app = bartok()
			.onError((e) => text(String((e as Error).message), { status: 400 }))
			.use(() => {
				throw new Error("early");
			})
			.get("/", () => text("ok"));
		const answer = await client(app).get("/");
		expect([answer.status, answer.body]).toEqual([400, "early"]);
	});

	it("throws after next(): a 500, reported, as from an afterSerialization", async () => {
		const app = bartok()
			.afterSerialization((response) => {
				response.headers.set("x-seen", String(response.status));
			})
			.use(async (_ctx, next) => {
				await next();
				throw new Error("late");
			})
			.get("/", () => text("ok"));
		const { get, reported } = client(app);
		const answer = await get("/");
		expect(answer.status).toBe(500);
		expect(answer.headers.get("x-seen")).toBe("500");
		expect(reported).toHaveLength(1);
	});

	it("cannot call next() twice", async () => {
		let second: unknown;
		const app = bartok()
			.use(async (_ctx, next) => {
				const response = await next();
				try {
					await next();
				} catch (e) {
					second = e;
				}
				return response;
			})
			.get("/", () => text("ok"));
		expect((await client(app).get("/")).body).toBe("ok");
		expect(second).toBeInstanceOf(TypeError);
	});

	it("has to return: one that does not is a type error", () => {
		bartok().use(
			// @ts-expect-error: nothing is returned
			(_ctx, next) => {
				void next();
			},
		);
		bartok().use(
			// @ts-expect-error: nor here, where it waits
			async (_ctx, next) => {
				await next();
			},
		);
		bartok().use(
			// @ts-expect-error: nor on every path
			(ctx, next) => {
				if (ctx.request.method === "GET") return next();
				return undefined;
			},
		);
		bartok().useDerive(
			"n",
			// @ts-expect-error: the same for one that defines a key
			(_ctx, next: Next<number>) => {
				void next(1);
			},
		);
		// What the types cannot tell: this one returns, and did not wait.
		bartok().use((_ctx, next) => {
			void (() => next());
			return text("early");
		});
	});

	it("cannot call next() after it has ended: nothing would clean up", async () => {
		const log: string[] = [];
		let late: unknown;
		const app = bartok()
			.use((_ctx, next) => {
				setTimeout(() => {
					try {
						void next();
					} catch (e) {
						late = e;
					}
				}, 5);
				return text("early");
			})
			.wrap(() => {
				log.push("taken");
				return {};
			})
			.get("/", () => {
				log.push("handler");
				return text("ok");
			});
		expect((await client(app).get("/")).body).toBe("early");
		await sleep(20);
		expect(late).toBeInstanceOf(TypeError);
		expect((late as Error).message).toMatch(/after the middleware had ended/);
		expect(log).toEqual([]);
	});
});

describe("a route that declines", () => {
	it("ends the function with a rejection, and then the next route runs", async () => {
		const log: string[] = [];
		const app = bartok()
			.onCleanup(() => void log.push("cleanup"))
			.use(async (ctx, next) => {
				log.push(`in ${ctx.request.path}`);
				try {
					const response = await next();
					log.push("back");
					return response;
				} catch (e) {
					log.push(e === DECLINED ? "declined" : "threw");
					throw e;
				} finally {
					log.push("finally");
				}
			})
			.get("/{name}", () => {
				log.push("first");
				return NO_MATCH;
			})
			.get("{+rest}", () => {
				log.push("second");
				return text("second");
			});
		const answer = await client(app).get("/a");
		expect(answer.body).toBe("second");
		expect(log).toEqual([
			"in /a",
			"first",
			"declined",
			"finally",
			"cleanup",
			"in /a",
			"second",
			"back",
			"finally",
			"cleanup",
		]);
	});
});

describe("for async local storage", () => {
	const store = new AsyncLocalStorage<() => any>();
	const getRequestContext = () => store.getStore()?.();

	const requestContext = compose().use((_ctx, next, current) =>
		store.run(current, next),
	);

	it("has the context of the request anywhere, also after a key was defined again", async () => {
		const seen: Record<string, unknown> = {};
		const deep = async () => {
			await sleep(2);
			const ctx = getRequestContext();
			return `${ctx.request.headers.get("x-id")}:${ctx.user}:${ctx.late}`;
		};
		const app = bartok()
			.afterSerialization(() => {
				seen.afterSerializationBefore = getRequestContext() !== undefined;
			})
			.derive("user", () => "nobody")
			.use(requestContext)
			.afterHandler(() => {
				seen.afterHandler = getRequestContext() !== undefined;
			})
			.afterSerialization(() => {
				seen.afterSerializationAfter = getRequestContext()?.user;
			})
			// Defined again: the context is copied here.
			.derive("user", async (ctx) => {
				await sleep(1);
				return `user ${ctx.request.headers.get("x-id")}`;
			})
			.derive("late", () => "late")
			.get("/", async () => text(await deep()));

		const { get } = client(app);
		const answers = await Promise.all(
			Array.from({ length: 50 }, (_, i) => get("/", { "x-id": String(i) })),
		);
		expect(answers.map((a) => a.body)).toEqual(
			Array.from({ length: 50 }, (_, i) => `${i}:user ${i}:late`),
		);
		expect(seen).toEqual({
			afterHandler: true,
			// The last context that the run made, also on the way back.
			afterSerializationAfter: expect.stringMatching(/^user \d+$/),
			// Outside: the hooks before the middleware, in the second round.
			afterSerializationBefore: false,
		});
		expect(getRequestContext()).toBeUndefined();
	});
});

describe("for a transaction of a library that takes a function", () => {
	// What such libraries have: the function's end commits, its throw rolls
	// back.
	const events: string[] = [];
	interface Tx {
		id: number;
	}
	const db = {
		async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
			events.push("begin");
			try {
				const result = await fn({ id: 1 });
				events.push("commit");
				return result;
			} catch (e) {
				events.push("rollback");
				throw e;
			}
		},
	};

	class Rollback extends Error {
		constructor(readonly response: Awaited<ReturnType<Next>>) {
			super("rollback");
		}
	}

	const transaction = compose().useDerive(
		"tx",
		async (_ctx, next: Next<Tx>) => {
			try {
				return await db.transaction(async (tx) => {
					const response = await next(tx);
					if (response.status >= 400) throw new Rollback(response);
					return response;
				});
			} catch (e) {
				if (e instanceof Rollback) return e.response;
				throw e;
			}
		},
	);

	const app = bartok()
		.use(transaction)
		.get("/ok", (ctx) => {
			expectTypeOf(ctx.tx).toEqualTypeOf<Tx>();
			return text(`tx ${ctx.tx.id}`);
		})
		.get("/missing", (ctx) => fail(ctx, "notFound", 404))
		.get("/throws", () => {
			throw new Error("boom");
		})
		.get("/declines", () => NO_MATCH)
		.get("{+rest}", () => text("other"));

	it("commits what was answered", async () => {
		events.length = 0;
		expect((await client(app).get("/ok")).body).toBe("tx 1");
		expect(events).toEqual(["begin", "commit"]);
	});

	it("rolls back for a failure and for what was thrown", async () => {
		events.length = 0;
		expect((await client(app).get("/missing")).status).toBe(404);
		expect((await client(app).get("/throws")).status).toBe(500);
		expect(events).toEqual(["begin", "rollback", "begin", "rollback"]);
	});

	it("rolls back for a route that declines, before the next one starts", async () => {
		events.length = 0;
		expect((await client(app).get("/declines")).body).toBe("other");
		expect(events).toEqual(["begin", "rollback", "begin", "commit"]);
	});
});

describe("for a timeout", () => {
	const log: string[] = [];

	const timeout = (ms: number) =>
		compose().use(async (ctx, next) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const rest = Promise.resolve(next());
			const expired = new Promise<"expired">((resolve) => {
				timer = setTimeout(() => resolve("expired"), ms);
			});
			const first = await Promise.race([rest, expired]);
			clearTimeout(timer);
			if (first !== "expired") return first;
			log.push("expired");
			void rest.then(
				(late) => log.push(`late ${late.status}`),
				() => log.push("late: declined"),
			);
			return fail(ctx, "tooSlow", 503);
		});

	const app = bartok()
		.afterSerialization((response) => {
			response.headers.set("access-control-allow-origin", "*");
			log.push(`afterSerialization before ${response.status}`);
		})
		.afterHandler((response) => {
			log.push(`afterHandler before ${response.status}`);
		})
		.wrap(() => {
			log.push("connection taken");
			return { onCleanup: () => void log.push("connection given back") };
		})
		.use(timeout(40))
		.afterSerialization((response) => {
			log.push(`afterSerialization after ${response.status}`);
		})
		.get("/fast", () => text("fast"))
		.get("/slow", async () => {
			await sleep(120);
			log.push("handler done");
			return text("slow");
		})
		.get("/never-decides", async () => {
			await sleep(120);
			return NO_MATCH;
		})
		.get("{+rest}", () => {
			log.push("the next route");
			return text("other");
		});

	it("leaves a handler that is in time alone", async () => {
		log.length = 0;
		const answer = await client(app).get("/fast");
		expect([answer.status, answer.body]).toEqual([200, "fast"]);
		expect(log).toEqual([
			"connection taken",
			"afterHandler before 200",
			"afterSerialization after 200",
			"afterSerialization before 200",
			"connection given back",
		]);
	});

	it("answers when the time is up, and the cleanups wait for the handler", async () => {
		log.length = 0;
		const started = performance.now();
		const answer = await client(app).get("/slow");
		const took = performance.now() - started;
		expect(answer.status).toBe(503);
		expect(answer.headers.get("access-control-allow-origin")).toBe("*");
		expect(took).toBeLessThan(100);
		expect(log).toEqual([
			"connection taken",
			"expired",
			"afterSerialization before 503",
		]);

		await sleep(150);
		expect(log.slice(3)).toEqual([
			"handler done",
			// Late, and for a response that nobody is sent:
			"afterHandler before 200",
			"afterSerialization after 200",
			"late 200",
			"connection given back",
		]);
	});

	it("does not go on to another route for a handler that declines late", async () => {
		log.length = 0;
		expect((await client(app).get("/never-decides")).status).toBe(503);
		await sleep(150);
		expect(log).toEqual([
			"connection taken",
			"expired",
			"afterSerialization before 503",
			"late: declined",
			"connection given back",
		]);
	});
});

describe("useDerive: a key that a middleware defines", () => {
	it("is in the context of what follows, and of nothing before it", async () => {
		const seen: unknown[] = [];
		const app = bartok()
			.beforeHandler((ctx) => {
				expectTypeOf(ctx).not.toHaveProperty("n");
			})
			.useDerive("n", (ctx, next: Next<number>) => {
				expectTypeOf(ctx).not.toHaveProperty("n");
				return next(1);
			})
			.derive("twice", (ctx) => {
				expectTypeOf(ctx.n).toEqualTypeOf<number>();
				return ctx.n * 2;
			})
			.afterHandler((_response, ctx) => void seen.push(ctx.n))
			.afterSerialization((_response, ctx) => void seen.push(ctx.n))
			.onCleanup((ctx) => void seen.push(ctx.n))
			.get("/", (ctx) => text(`${ctx.n} ${ctx.twice}`));

		expect((await client(app).get("/")).body).toBe("1 2");
		expect(seen).toEqual([1, 1, 1]);
	});

	it("is in the context from the start, as every key of the chain is", () => {
		const keys: string[][] = [];
		const app = bartok()
			.beforeHandler((ctx) => void keys.push(Object.keys(ctx)))
			.useDerive("n", (_ctx, next: Next<number>) => next(1))
			.get("/", (ctx) => {
				keys.push(Object.keys(ctx));
				return text("ok");
			});
		void createFetchHandler(app.createHandler())(new Request("http://x/"));
		expect(keys[0]).toContain("n");
		expect(keys[1]).toEqual(keys[0]);
	});

	it("defines a key again as derive does: who had the context keeps the old value", async () => {
		const seen: string[] = [];
		const app = bartok()
			.derive("user", () => "nobody")
			.afterHandler((_response, ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<string>();
				seen.push(`afterHandler before: ${ctx.user}`);
			})
			.afterSerialization(
				(_response, ctx) =>
					void seen.push(`afterSerialization before: ${ctx.user}`),
			)
			.onCleanup((ctx) => void seen.push(`cleanup before: ${ctx.user}`))
			.useDerive("user", (ctx, next: Next<{ id: number }>) => {
				seen.push(`middleware: ${ctx.user}`);
				return next({ id: 1 });
			})
			.afterHandler((_response, ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<{ id: number }>();
				seen.push(`afterHandler after: ${ctx.user.id}`);
			})
			.onCleanup((ctx) => void seen.push(`cleanup after: ${ctx.user.id}`))
			.get("/", (ctx) => text(String(ctx.user.id)))
			.get("/throws", () => {
				throw new Error("boom");
			});

		const { get } = client(app);
		expect((await get("/")).body).toBe("1");
		expect(seen).toEqual([
			"middleware: nobody",
			"afterHandler after: 1",
			"afterHandler before: nobody",
			"afterSerialization before: nobody",
			"cleanup after: 1",
			"cleanup before: nobody",
		]);

		seen.length = 0;
		expect((await get("/throws")).status).toBe(500);
		expect(seen).toEqual([
			"middleware: nobody",
			"afterSerialization before: nobody",
			"cleanup after: 1",
			"cleanup before: nobody",
		]);
	});

	it("leaves the contexts in their places when it answers without next()", async () => {
		const seen: string[] = [];
		const app = bartok()
			.derive("user", () => "nobody")
			.afterHandler((_response, ctx) => void seen.push(ctx.user))
			.onCleanup((ctx) => void seen.push(`cleanup: ${ctx.user}`))
			.useDerive("user", (): ReturnType<typeof text> =>
				text("no", { status: 403 }),
			)
			.onCleanup(() => void seen.push("not reached"))
			.get("/", () => text("ok"));
		expect((await client(app).get("/")).status).toBe(403);
		expect(seen).toEqual(["nobody", "cleanup: nobody"]);
	});

	it("is each request's own", async () => {
		let n = 0;
		const app = bartok()
			.useDerive("n", (_ctx, next: Next<number>) => next(++n))
			.get("/", async (ctx) => {
				await sleep(5);
				return text(String(ctx.n));
			});
		const { get } = client(app);
		const answers = await Promise.all([get("/"), get("/"), get("/")]);
		expect(answers.map((a) => a.body)).toEqual(["1", "2", "3"]);
	});

	it("leaves a run synchronous that is", () => {
		const app = bartok()
			.derive("n", () => 0)
			.beforeHandler(() => {})
			.useDerive("n", (_ctx, next: Next<number>) => next(1))
			.get("/", (ctx) => text(String(ctx.n)));
		const handle = createFetchHandler(app.createHandler());
		expect(handle(new Request("http://x/"))).not.toBeInstanceOf(Promise);
	});

	it("nests with other middleware, each with its own key", async () => {
		const app = bartok()
			.useDerive("a", (_ctx, next: Next<string>) => next("a"))
			.use((_ctx, next) => next())
			.useDerive("b", async (ctx, next: Next<string>) => next(ctx.a + "b"))
			.useDerive("a", (ctx, next: Next<string>) => next(ctx.a + ctx.b))
			.get("/", (ctx) => text(`${ctx.a} ${ctx.b}`));
		expect((await client(app).get("/")).body).toBe("aab ab");
	});

	it("takes the value as what a derive returns: a promise is waited for", async () => {
		const app = bartok()
			.useDerive("n", (_ctx, next: Next<Promise<number>>) =>
				next(Promise.resolve(1)),
			)
			.get("/", (ctx) => {
				expectTypeOf(ctx.n).toEqualTypeOf<number>();
				return text(String(ctx.n));
			});
		expect((await client(app).get("/")).body).toBe("1");
	});

	it("has the type of its value said, on next or as type arguments", () => {
		bartok().useDerive("n", (_ctx, next) => {
			// @ts-expect-error: the type of the value was not said
			void (() => next(1));
			// @ts-expect-error: and without a value there is no key
			return next();
		});
		bartok()
			.useDerive("n", (_ctx, next: Next<number>) => {
				// @ts-expect-error: the value is not given
				void (() => next());
				// @ts-expect-error: nor is this a number
				void (() => next("1"));
				return next(1);
			})
			.get("/", (ctx) => {
				expectTypeOf(ctx.n).toEqualTypeOf<number>();
				return text("ok");
			});
		bartok()
			.useDerive<"n", number>("n", (_ctx, next) => next(1))
			.get("/", (ctx) => {
				expectTypeOf(ctx.n).toEqualTypeOf<number>();
				return text("ok");
			});
	});

	it("is not what use() does: its next takes nothing", () => {
		bartok().use((_ctx, next) => {
			expectTypeOf(next).parameters.toEqualTypeOf<[]>();
			// @ts-expect-error: a value is for useDerive
			void (() => next(1));
			return next();
		});
	});
});

describe("the responses of a middleware", () => {
	it("are among the responses of the routes after it", () => {
		const handler = compose()
			.use(async (_ctx, next) => {
				const response = await next();
				if (response.status === 200) return response;
				return json({ late: true }, { status: 503 });
			})
			.createHandler(() => text("ok"));
		void handler;
		type Produced = ProducedBy<typeof handler>;
		expectTypeOf<
			Extract<Produced, { status: 503 }>["typedBody"]
		>().toEqualTypeOf<{
			late: boolean;
		}>();
		expectTypeOf<
			Extract<Produced, { status: 200 }>["typedBody"]
		>().toEqualTypeOf<string>();
	});
});

describe("a failure beside what next() gave", () => {
	// A typed response is a serialized one by its shape, so TypeScript
	// would fold the two into one where a function returns both.
	const guard = (): boolean => true;
	type Status<H> = ProducedBy<H> extends { status: infer S } ? S : never;

	it("is kept in the types of a middleware that returns in two places", () => {
		const first = compose()
			.use((ctx, next) => {
				if (guard()) return fail(ctx, "forbidden", 403);
				return next();
			})
			.createHandler(() => text("ok"));
		void first;
		expectTypeOf<Status<typeof first>>().toEqualTypeOf<200 | 403>();

		const after = compose()
			.use(async (ctx, next) => {
				const response = await next();
				if (guard()) return fail(ctx, "conflict", 409);
				return response;
			})
			.createHandler(() => text("ok"));
		void after;
		expectTypeOf<Status<typeof after>>().toEqualTypeOf<200 | 409>();

		const chained = compose()
			.useDerive("n", (ctx, next: Next<number>) => {
				const rest = next(1);
				if (guard()) return rest;
				return Promise.resolve(rest).then((response) =>
					guard() ? response : fail(ctx, "late", 503),
				);
			})
			.createHandler(() => text("ok"));
		void chained;
		expectTypeOf<Status<typeof chained>>().toEqualTypeOf<200 | 503>();
	});

	it("leaves what next() gave a response like any other", async () => {
		const app = bartok()
			.use(async (_ctx, next) => {
				const response = await next();
				expectTypeOf(response.status).toEqualTypeOf<number>();
				response.headers.set("x-seen", "1");
				return response;
			})
			.get("/", () => text("ok"));
		expect((await client(app).get("/")).headers.get("x-seen")).toBe("1");
	});
});

describe("where a middleware runs", () => {
	const log: string[] = [];
	const logged = async (_ctx: unknown, next: Next) => {
		log.push("in");
		const response = await next();
		log.push(`back ${response.status}`);
		return response;
	};

	it("is for the requests that a route after it takes", async () => {
		log.length = 0;
		const app = bartok()
			.get("/before", () => text("before"))
			.use(logged)
			.get("/after", () => text("after"));
		const { get } = client(app);
		expect((await get("/before")).body).toBe("before");
		expect((await get("/missing")).status).toBe(404);
		expect(log).toEqual([]);
		expect((await get("/after")).body).toBe("after");
		expect(log).toEqual(["in", "back 200"]);
	});

	it("is for what no route takes where an onNoRoute comes after it", async () => {
		log.length = 0;
		const app = bartok()
			.use(logged)
			.get("/", () => text("ok"))
			.onNoRoute();
		expect((await client(app).get("/missing")).status).toBe(404);
		expect(log).toEqual(["in", "back 404"]);
	});

	it("is for one route among the hooks of that route", async () => {
		log.length = 0;
		const app = bartok()
			.get("/", compose().use(logged), () => text("ok"))
			.get("/other", () => text("other"));
		const { get } = client(app);
		await get("/other");
		expect(log).toEqual([]);
		await get("/");
		expect(log).toEqual(["in", "back 200"]);
	});

	it("comes with a plugin, to the routes after the plugin too", async () => {
		log.length = 0;
		const logging = plugin()
			.useDerive("n", (_ctx, next: Next<number>) => {
				log.push("in");
				return next(1);
			})
			.get("/inside", (ctx) => text(String(ctx.n)));
		const app = bartok()
			.use(logging)
			.get("/outside", (ctx) => text(String(ctx.n)));
		const { get } = client(app);
		expect((await get("/inside")).body).toBe("1");
		expect((await get("/outside")).body).toBe("1");
		expect(log).toEqual(["in", "in"]);
	});

	it("has no paths: under a prefix it is refused", () => {
		expect(() =>
			// @ts-expect-error: a prefix is for routes
			bartok().use("/api", logged),
		).toThrow(/Only an app or a plugin can be used under the prefix/);
	});
});
