import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { createFetchHandler } from "../adapter-fetch/index.ts";
import type { ProducedBy } from "../composer.ts";
import {
	bartok,
	BartokResponse,
	compose,
	errorMap,
	json,
	meta,
	NO_MATCH,
	text,
} from "../index.ts";
import { timeLimit, timeout, type RequestTimeout } from "./index.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function client(app: { createHandler(options?: any): any }) {
	const reported: unknown[] = [];
	const handle = createFetchHandler(
		app.createHandler({
			onUnhandledError: (e: unknown) => reported.push(e),
		}),
	);
	const get = async (path: string) => {
		const response = await handle(new Request("http://x" + path));
		return {
			status: response.status,
			headers: response.headers,
			body: await response.text(),
		};
	};
	return { get, handle, reported };
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("a request that is in time", () => {
	it("is answered as without a timeout, and its timer is cleared", async () => {
		const set = vi.spyOn(globalThis, "setTimeout");
		const clear = vi.spyOn(globalThis, "clearTimeout");
		const app = bartok()
			.use(timeout(1000))
			.get("/", async () => {
				await Promise.resolve();
				return text("ok");
			});
		const { handle } = client(app);
		const response = await handle(new Request("http://x/"));
		expect(await response.text()).toBe("ok");
		const timers = set.mock.calls.filter((call) => call[1] === 1000);
		expect(timers).toHaveLength(1);
		expect(clear).toHaveBeenCalledWith(set.mock.results[0]!.value);
	});

	it("gets no timer where nothing waits, and stays synchronous", () => {
		const set = vi.spyOn(globalThis, "setTimeout");
		const app = bartok()
			.use(timeout(1000))
			.get("/", () => text("ok"));
		const handle = createFetchHandler(app.createHandler());
		expect(handle(new Request("http://x/"))).not.toBeInstanceOf(Promise);
		expect(set).not.toHaveBeenCalled();
	});

	it("makes no signal that nobody reads", async () => {
		const made = vi.spyOn(globalThis, "AbortController");
		const seen: unknown[] = [];
		const app = bartok()
			.use(timeout(1000))
			.get("/unread", async (ctx) => {
				await Promise.resolve();
				seen.push(ctx.timeout.ms, ctx.timeout.expired);
				return text("ok");
			})
			.get("/read", async (ctx) => {
				await Promise.resolve();
				expectTypeOf(ctx.timeout).toEqualTypeOf<RequestTimeout>();
				seen.push(ctx.timeout.signal === ctx.timeout.signal);
				seen.push(ctx.timeout.signal.aborted);
				return text("ok");
			});
		const { get } = client(app);
		// Whatever a request makes of its own (a `Request` has a signal),
		// the one that reads the timeout's makes one more.
		const before = made.mock.calls.length;
		await get("/unread");
		const unread = made.mock.calls.length - before;
		await get("/read");
		expect(made.mock.calls.length - before - unread).toBe(unread + 1);
		expect(seen).toEqual([1000, false, true, false]);
	});
});

describe("a request that takes too long", () => {
	const log: string[] = [];
	let aborted: unknown;

	const app = bartok()
		.afterSerialization((response) => {
			response.headers.set("access-control-allow-origin", "*");
			log.push(`afterSerialization before ${response.status}`);
		})
		.wrap(() => {
			log.push("connection taken");
			return { onCleanup: () => void log.push("connection given back") };
		})
		.use(timeout(40))
		.afterSerialization((response) => {
			log.push(`afterSerialization after ${response.status}`);
		})
		.get("/slow", async (ctx) => {
			const signal = ctx.timeout.signal;
			signal.addEventListener("abort", () => {
				aborted = signal.reason;
				log.push("aborted");
			});
			await sleep(120);
			log.push(`handler done, expired: ${ctx.timeout.expired}`);
			return text("slow");
		})
		.get("/late-reader", async (ctx) => {
			await sleep(120);
			const signal = ctx.timeout.signal;
			log.push(`read late: ${signal.aborted} ${(signal.reason as Error).name}`);
			return text("slow");
		})
		.get("/declines-late", async () => {
			await sleep(120);
			return NO_MATCH;
		})
		.get("{+rest}", () => {
			log.push("the next route");
			return text("other");
		});

	it("is answered 503 when the time is up, and the hooks before the timeout see that", async () => {
		log.length = 0;
		aborted = undefined;
		const { get, reported } = client(app);
		const started = performance.now();
		const answer = await get("/slow");
		expect(performance.now() - started).toBeLessThan(100);
		expect([answer.status, answer.body]).toEqual([503, ""]);
		expect(answer.headers.get("access-control-allow-origin")).toBe("*");
		expect(log).toEqual([
			"connection taken",
			"aborted",
			"afterSerialization before 503",
		]);
		expect(aborted).toBeInstanceOf(DOMException);
		expect((aborted as DOMException).name).toBe("TimeoutError");

		// The handler runs on, and the cleanups wait for it.
		await sleep(150);
		expect(log.slice(3)).toEqual([
			"handler done, expired: true",
			"afterSerialization after 200",
			"connection given back",
		]);
		// It was answered: nothing is reported.
		expect(reported).toEqual([]);
	});

	it("gives a signal that has aborted to who reads it late", async () => {
		log.length = 0;
		expect((await client(app).get("/late-reader")).status).toBe(503);
		await sleep(150);
		expect(log).toContain("read late: true TimeoutError");
	});

	it("does not go on to another route for a handler that declines late", async () => {
		log.length = 0;
		expect((await client(app).get("/declines-late")).status).toBe(503);
		await sleep(150);
		expect(log).not.toContain("the next route");
		expect(log.at(-1)).toBe("connection given back");
	});

	it("closes the body of what comes late", async () => {
		let closed = false;
		const slow = bartok()
			.use(timeout(20))
			.get("/", async () => {
				await sleep(60);
				async function* body() {
					try {
						yield new TextEncoder().encode("late");
					} finally {
						closed = true;
					}
				}
				const stream = body();
				// Started, as a body is that was read from.
				await stream.next();
				return new BartokResponse(stream);
			});
		expect((await client(slow).get("/")).status).toBe(503);
		await sleep(80);
		expect(closed).toBe(true);
	});

	it("is what the error map says, with the time", async () => {
		const mapped = bartok()
			.use(
				errorMap({
					timeout: ({ ms }) => json({ error: "too_slow", ms }, { status: 504 }),
				}),
			)
			.use(timeout(20))
			.get("/", async () => {
				await sleep(60);
				return text("slow");
			});
		const answer = await client(mapped).get("/");
		expect(answer.status).toBe(504);
		expect(JSON.parse(answer.body)).toEqual({ error: "too_slow", ms: 20 });
	});

	it("is a 500 that is reported when the entry of the error map throws", async () => {
		const broken = bartok()
			.use(
				errorMap({
					timeout: (): never => {
						throw new Error("the map is broken");
					},
				}),
			)
			.use(timeout(20))
			.get("/", async () => {
				await sleep(60);
				return text("slow");
			});
		const { get, reported } = client(broken);
		expect((await get("/")).status).toBe(500);
		expect(reported).toHaveLength(1);
	});
});

describe("what is timed", () => {
	it("is the hooks after the timeout too, and not the ones before it", async () => {
		const app = bartok()
			.derive("before", async () => {
				await sleep(60);
				return 1;
			})
			.get("/before", compose().use(timeout(20)), () => text("ok"))
			.use(timeout(20))
			.derive("after", async () => {
				await sleep(60);
				return 1;
			})
			.get("/after", () => text("ok"));
		const { get } = client(app);
		expect((await get("/before")).status).toBe(200);
		expect((await get("/after")).status).toBe(503);
	});

	it("is not a body that is streamed", async () => {
		const app = bartok()
			.use(timeout(20))
			.get("/", () => {
				async function* body() {
					yield new TextEncoder().encode("a");
					await sleep(60);
					yield new TextEncoder().encode("b");
				}
				return new BartokResponse(body());
			});
		const answer = await client(app).get("/");
		expect([answer.status, answer.body]).toEqual([200, "ab"]);
	});

	it("is a route that declines in time: the next route has the time again", async () => {
		const app = bartok()
			.use(timeout(50))
			.get("/{name}", async () => {
				await sleep(30);
				return NO_MATCH;
			})
			.get("{+rest}", async () => {
				await sleep(30);
				return text("second");
			});
		const answer = await client(app).get("/a");
		expect([answer.status, answer.body]).toEqual([200, "second"]);
	});
});

describe("the time of a route", () => {
	const app = bartok()
		.use(timeout(20))
		.get("/default", async (ctx) => {
			await sleep(60);
			return text(String(ctx.timeout.ms));
		})
		.get("/longer", meta(timeLimit, 500), async (ctx) => {
			await sleep(60);
			return text(String(ctx.timeout.ms));
		})
		.get("/none", meta(timeLimit, Infinity), async (ctx) => {
			await sleep(60);
			return text(String(ctx.timeout.ms));
		});

	it("is what timeout() was given", async () => {
		expect((await client(app).get("/default")).status).toBe(503);
	});

	it("is what the route says: longer, or none", async () => {
		const set = vi.spyOn(globalThis, "setTimeout");
		const { get } = client(app);
		expect((await get("/longer")).body).toBe("500");
		expect((await get("/none")).body).toBe("Infinity");
		// No timer for the one without a limit.
		expect(set.mock.calls.filter((call) => call[1] === Infinity)).toEqual([]);
	});

	it("can be said by the routes alone, with none for the rest", async () => {
		const some = bartok()
			.use(timeout(Infinity))
			.get("/free", async () => {
				await sleep(40);
				return text("free");
			})
			.get("/timed", meta(timeLimit, 20), async () => {
				await sleep(60);
				return text("timed");
			});
		const { get } = client(some);
		expect((await get("/free")).status).toBe(200);
		expect((await get("/timed")).status).toBe(503);
	});

	it("has to be a time", () => {
		for (const bad of [0, -1, NaN, "5s" as unknown as number]) {
			expect(() => timeout(bad)).toThrow(/a number of milliseconds above 0/);
		}
	});
});

describe("the types", () => {
	it("add the failure to the responses of the routes, as the error map makes it", () => {
		const plain = compose()
			.use(timeout(1000))
			.createHandler(() => text("ok"));
		void plain;
		type Plain = ProducedBy<typeof plain>;
		expectTypeOf<
			Extract<Plain, { status: 503 }>["error"]
		>().toEqualTypeOf<"timeout">();

		const mapped = compose()
			.use(
				errorMap({
					timeout: ({ ms }) => {
						expectTypeOf(ms).toEqualTypeOf<number>();
						return json({ slow: true }, { status: 504 });
					},
				}),
			)
			.use(timeout(1000))
			.createHandler(() => text("ok"));
		void mapped;
		type Mapped = ProducedBy<typeof mapped>;
		expectTypeOf<Extract<Mapped, { status: 503 }>>().toBeNever();
		expectTypeOf<
			Extract<Mapped, { status: 504 }>["typedBody"]
		>().toEqualTypeOf<{
			slow: boolean;
		}>();
	});
});
