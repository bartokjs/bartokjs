import { describe, expect, test, vi } from "vitest";
import { NO_MATCH, rewrite, type Handler } from "./composer.ts";
import { bartok, compose } from "./http.ts";
import type { BartokRequest, BaseContext } from "./request.ts";
import { text, type SerializedResponse } from "./response.ts";

function request(path: string): BaseContext {
	const fake = {
		method: "GET",
		path,
		originalPath: path,
		queryString: "",
		headers: new Headers(),
		rewrite(to: string) {
			fake.path = to;
		},
	};
	return { request: fake as unknown as BartokRequest };
}

async function call(
	handler: Handler<BaseContext, SerializedResponse, any>,
	path: string,
): Promise<string> {
	const response = await handler(request(path));
	const body = typeof response.body === "string" ? ` ${response.body}` : "";
	return `${response.status}${body}`;
}

describe("onCleanup", () => {
	test("runs last, the last one added first, with the context", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.onCleanup(() => void ran.push("cleanup 1"))
			.afterSerialization(() => void ran.push("afterSerialization 1"))
			.derive("user", () => "x")
			.onCleanup((ctx) => void ran.push(`cleanup 2 for ${ctx.user}`))
			.afterSerialization(() => void ran.push("afterSerialization 2"))
			.afterHandler(() => void ran.push("afterHandler"))
			.get("/a", () => {
				ran.push("handler");
				return text("a");
			})
			.createHandler();

		expect(await call(handler, "/a")).toBe("200 a");
		expect(ran).toEqual([
			"handler",
			"afterHandler",
			"afterSerialization 2",
			"afterSerialization 1",
			"cleanup 2 for x",
			"cleanup 1",
		]);
	});

	test("runs after an error, handled or not", async () => {
		const cleanup = vi.fn();
		const onUnhandledError = vi.fn();
		const handler = bartok()
			.onCleanup(cleanup)
			.get("/unhandled", () => {
				throw new Error("broken");
			})
			.get(
				"/handled",
				compose().onError(() => text("caught", { status: 500 })),
				() => {
					throw new Error("broken");
				},
			)
			.createHandler({ onUnhandledError });

		expect(await call(handler, "/unhandled")).toBe("500 Internal Server Error");
		expect(cleanup).toHaveBeenCalledTimes(1);
		expect(await call(handler, "/handled")).toBe("500 caught");
		expect(cleanup).toHaveBeenCalledTimes(2);
	});

	test("runs for the hooks that the run got to, and no further", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.onCleanup(() => void ran.push("before"))
			.beforeHandler(() => text("stopped"))
			.onCleanup(() => void ran.push("after"))
			.get("/a", () => text("a"))
			.createHandler();
		expect(await call(handler, "/a")).toBe("200 stopped");
		expect(ran).toEqual(["before"]);
	});

	test("stays synchronous when nothing returns a promise", () => {
		const cleanup = vi.fn();
		const handler = bartok()
			.onCleanup(cleanup)
			.get("/a", () => text("a"))
			.createHandler();
		const response = handler(request("/a"));
		expect(response).not.toBeInstanceOf(Promise);
		expect(cleanup).toHaveBeenCalledOnce();
	});

	test("is waited for when it returns a promise", async () => {
		let done = false;
		const handler = bartok()
			.onCleanup(async () => {
				await new Promise((resolve) => setTimeout(resolve, 5));
				done = true;
			})
			.get("/a", () => text("a"))
			.createHandler();
		expect(await call(handler, "/a")).toBe("200 a");
		expect(done).toBe(true);
	});

	test("an error from it is reported and changes nothing else", async () => {
		const ran: string[] = [];
		const onUnhandledError = vi.fn();
		const onError = vi.fn();
		const handler = bartok()
			.onError(onError)
			.onCleanup(() => void ran.push("first"))
			.onCleanup(() => {
				throw new Error("sync");
			})
			.onCleanup(() => Promise.reject(new Error("async")))
			.onCleanup(() => void ran.push("last"))
			.get("/a", () => text("a"))
			.createHandler({ onUnhandledError });

		expect(await call(handler, "/a")).toBe("200 a");
		expect(ran).toEqual(["last", "first"]);
		expect(onUnhandledError.mock.calls.map(([e]) => String(e))).toEqual([
			"Error: async",
			"Error: sync",
		]);
		expect(onError).not.toHaveBeenCalled();
	});

	test("works for a chain without routes", async () => {
		const cleanup = vi.fn();
		const handler = compose()
			.onCleanup(cleanup)
			.createHandler(() => text("a"));
		const response = await handler(request("/"));
		expect(response.body).toBe("a");
		expect(cleanup).toHaveBeenCalledOnce();
	});
});

describe("a cleanup that wrap returns", () => {
	test("runs after the other hooks of the wrap", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.wrap(() => {
				ran.push("in");
				return {
					afterHandler: () => void ran.push("afterHandler"),
					afterSerialization: () => void ran.push("afterSerialization"),
					onCleanup: () => void ran.push("cleanup"),
				};
			})
			.get("/a", () => text("a"))
			.createHandler();
		expect(await call(handler, "/a")).toBe("200 a");
		expect(ran).toEqual([
			"in",
			"afterHandler",
			"afterSerialization",
			"cleanup",
		]);
	});

	test("can be the only one, also of wrapDerive", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.wrap(() => ({ onCleanup: () => void ran.push("wrap") }))
			.wrapDerive("lease", () => ({
				value: "lease",
				onCleanup: () => void ran.push("wrapDerive"),
			}))
			.get("/a", (ctx) => text(ctx.lease))
			.createHandler();
		expect(await call(handler, "/a")).toBe("200 lease");
		expect(ran).toEqual(["wrapDerive", "wrap"]);
	});

	test("runs after an error", async () => {
		const cleanup = vi.fn();
		const handler = bartok()
			.wrap(() => ({ onCleanup: cleanup }))
			.get("/a", () => {
				throw new Error("broken");
			})
			.createHandler({ onUnhandledError: () => {} });
		expect(await call(handler, "/a")).toBe("500 Internal Server Error");
		expect(cleanup).toHaveBeenCalledOnce();
	});
});

describe("a run that ends without a response", () => {
	// What a hook of the chain takes on the way in, it gives back before the
	// next route takes it again.
	function leased() {
		const log: string[] = [];
		let held = 0;
		const chain = bartok().wrap(() => {
			if (held !== 0) log.push("taken while held");
			held++;
			log.push("take");
			return {
				afterSerialization: () => void log.push("afterSerialization"),
				onCleanup: () => {
					held--;
					log.push("give back");
				},
			};
		});
		return { log, chain };
	}

	test("NO_MATCH: the cleanup runs, before the next route starts", async () => {
		const { log, chain } = leased();
		const handler = chain
			.get("/a", () => {
				log.push("first");
				return NO_MATCH;
			})
			.get("/a", () => {
				log.push("second");
				return text("second");
			})
			.createHandler();

		expect(await call(handler, "/a")).toBe("200 second");
		expect(log).toEqual([
			"take",
			"first",
			"give back",
			"take",
			"second",
			"afterSerialization",
			"give back",
		]);
	});

	test("a rewrite: the same", async () => {
		const { log, chain } = leased();
		const handler = chain
			.get("/a", () => rewrite("/b"))
			.get("/b", () => text("b"))
			.createHandler();

		expect(await call(handler, "/a")).toBe("200 b");
		expect(log).toEqual([
			"take",
			"give back",
			"take",
			"afterSerialization",
			"give back",
		]);
	});

	test("a decline with nothing to go on to", async () => {
		const { log, chain } = leased();
		const handler = chain.get("/a", () => NO_MATCH).createHandler();
		expect(await call(handler, "/a")).toBe("404");
		expect(log).toEqual(["take", "give back"]);
	});

	test("a cleanup of the chain, and one that takes its time", async () => {
		const log: string[] = [];
		const handler = bartok()
			.onCleanup(async () => {
				await new Promise((resolve) => setTimeout(resolve, 5));
				log.push("cleanup");
			})
			.get("/a", () => NO_MATCH)
			.get("/a", () => {
				log.push("second");
				return text("second");
			})
			.createHandler();
		expect(await call(handler, "/a")).toBe("200 second");
		expect(log).toEqual(["cleanup", "second", "cleanup"]);
	});

	test("only the hooks before the one that declined", async () => {
		const ran: string[] = [];
		const handler = bartok()
			.onCleanup(() => void ran.push("before"))
			.beforeHandler(() => NO_MATCH)
			.onCleanup(() => void ran.push("after"))
			.get("/a", () => text("a"))
			.createHandler();
		expect(await call(handler, "/a")).toBe("404");
		expect(ran).toEqual(["before"]);
	});

	test("stays synchronous when nothing returns a promise", () => {
		const cleanup = vi.fn();
		const handler = bartok()
			.onCleanup(cleanup)
			.get("/a", () => NO_MATCH)
			.get("/a", () => text("second"))
			.createHandler();
		const response = handler(request("/a"));
		expect(response).not.toBeInstanceOf(Promise);
		expect(cleanup).toHaveBeenCalledTimes(2);
	});

	test("an error from the cleanup does not stop the request going on", async () => {
		const onUnhandledError = vi.fn();
		const handler = bartok()
			.get(
				"/a",
				compose().onCleanup(() => {
					throw new Error("cleanup");
				}),
				() => NO_MATCH,
			)
			.get("/a", () => text("second"))
			.createHandler({ onUnhandledError });
		expect(await call(handler, "/a")).toBe("200 second");
		expect(onUnhandledError).toHaveBeenCalledOnce();
	});
});
