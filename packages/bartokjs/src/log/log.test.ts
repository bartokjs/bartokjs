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
import {
	bartok,
	fail,
	json,
	NO_MATCH,
	RequestAbortedError,
	text,
} from "../index.ts";
import { requestId } from "../request-id/index.ts";
import { timeout } from "../timeout/index.ts";
import {
	consoleLogger,
	logOptions,
	logUnhandledError,
	requestLog,
	type Logger,
	type LogLevel,
} from "./index.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// What was written, by the method of `console` that it went through.
let written: { via: LogLevel; line: string }[] = [];

beforeEach(() => {
	written = [];
	for (const via of ["debug", "info", "warn", "error"] as const) {
		vi.spyOn(console, via).mockImplementation((line: string) => {
			written.push({ via, line });
		});
	}
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

const parsed = (): Record<string, unknown>[] =>
	written.map(({ via, line }) => ({
		via,
		...(JSON.parse(line) as Record<string, unknown>),
	}));

function terminal(is: boolean) {
	const before = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
	Object.defineProperty(process.stdout, "isTTY", {
		value: is,
		configurable: true,
	});
	return () => {
		if (before) Object.defineProperty(process.stdout, "isTTY", before);
		else delete (process.stdout as { isTTY?: boolean }).isTTY;
	};
}

describe("consoleLogger, as JSON", () => {
	it("writes a line for a call, through the method of its level", () => {
		const log = consoleLogger({ format: "json", level: "debug" });
		log.debug("a");
		log.info({ n: 1 }, "b");
		log.warn({ n: 2 });
		log.error({ n: 3 }, "d");
		expect(parsed()).toEqual([
			{ via: "debug", level: "debug", time: expect.any(Number), msg: "a" },
			{ via: "info", level: "info", time: expect.any(Number), n: 1, msg: "b" },
			{ via: "warn", level: "warn", time: expect.any(Number), n: 2 },
			{
				via: "error",
				level: "error",
				time: expect.any(Number),
				n: 3,
				msg: "d",
			},
		]);
	});

	it("writes nothing below its level, which is info unless said", () => {
		const log = consoleLogger({ format: "json" });
		log.debug("no");
		log.info("yes");
		consoleLogger({ format: "json", level: "error" }).warn("no");
		expect(parsed().map((line) => line.msg)).toEqual(["yes"]);
	});

	it("writes nothing at all when its level is silent, nor do its children", () => {
		const log = consoleLogger({ format: "json", level: "silent" });
		log.debug("no");
		log.info("no");
		log.warn("no");
		log.error("no");
		log.child({ a: 1 }).error("no");
		expect(written).toEqual([]);
	});

	it("throws for a level that is none", () => {
		expect(() => consoleLogger({ level: "fatal" as never })).toThrow(
			'the level must be "debug", "info", "warn", "error", or "silent", not "fatal"',
		);
	});

	it("has children that write their fields with every line", () => {
		const log = consoleLogger({ format: "json" });
		const child = log.child({ requestId: "r1", a: 1 }).child({ b: 2 });
		child.info({ a: 3 }, "x");
		log.info("y");
		expect(parsed()).toEqual([
			expect.objectContaining({ requestId: "r1", a: 3, b: 2, msg: "x" }),
			expect.not.objectContaining({ requestId: "r1" }),
		]);
	});

	it("says what an error is, which JSON would not", () => {
		const log = consoleLogger({ format: "json" });
		const error = new TypeError("no good", { cause: new Error("the cause") });
		log.error({ err: error }, "failed");
		const [line] = parsed();
		expect(line!.err).toEqual({
			name: "TypeError",
			message: "no good",
			stack: expect.stringContaining("TypeError: no good"),
			cause: expect.objectContaining({ message: "the cause" }),
		});
	});

	it("writes a line all the same for fields that cannot be written", () => {
		const log = consoleLogger({ format: "json" });
		const circle: Record<string, unknown> = {};
		circle.self = circle;
		log.info({ circle, big: 1n }, "still");
		const [line] = parsed();
		expect(line).toEqual(
			expect.objectContaining({ msg: "still", unwritable: expect.any(String) }),
		);
	});
});

describe("consoleLogger, to read", () => {
	it("writes the time, the level, the message and the fields", () => {
		const log = consoleLogger({ format: "text" });
		log.warn(
			{ status: 404, path: "/a b", who: "x", none: undefined },
			"request",
		);
		expect(written[0]!.line).toMatch(
			/^\d\d:\d\d:\d\d\.\d{3} WARN {2}request status=404 path="\/a b" who=x$/,
		);
	});

	it("writes the stack of an error under the line", () => {
		const log = consoleLogger({ format: "text" });
		log.error({ err: new Error("no good") }, "failed");
		const lines = written[0]!.line.split("\n");
		expect(lines[0]).toMatch(/ERROR failed err="Error: no good"$/);
		expect(lines[1]).toBe("Error: no good");
		expect(lines[2]).toMatch(/^\s+at /);
	});
});

describe("the form of consoleLogger where none is said", () => {
	it("is JSON where the output is no terminal", () => {
		const back = terminal(false);
		consoleLogger().info("x");
		back();
		expect(() => JSON.parse(written[0]!.line) as unknown).not.toThrow();
	});

	it("is to read in a terminal, with colors unless NO_COLOR says no", () => {
		const back = terminal(true);
		vi.stubEnv("NO_COLOR", "");
		consoleLogger().info("x");
		vi.stubEnv("NO_COLOR", "1");
		consoleLogger().info("x");
		// Said outright, it is not asked.
		consoleLogger({ format: "json" }).info("x");
		back();
		expect(written[0]!.line).toMatch(
			// oxlint-disable-next-line no-control-regex -- the colors
			/^\d\d:\d\d:\d\d\.\d{3} \x1b\[32mINFO \x1b\[0m x$/,
		);
		expect(written[1]!.line).toMatch(/^\d\d:\d\d:\d\d\.\d{3} INFO {2}x$/);
		expect(JSON.parse(written[2]!.line)).toEqual(
			expect.objectContaining({ msg: "x" }),
		);
	});

	it("refuses a level or a form that is none", () => {
		expect(() => consoleLogger({ level: "trace" as LogLevel })).toThrow(
			/level/,
		);
		expect(() => consoleLogger({ format: "pretty" as "text" })).toThrow(
			/format/,
		);
	});
});

function client(app: { createHandler(options?: any): any }, options?: object) {
	const handle = createFetchHandler(
		app.createHandler({ onUnhandledError: () => {}, ...options }),
	);
	return async (path: string, headers: Record<string, string> = {}) => {
		const response = await handle(new Request("http://x" + path, { headers }));
		await response.text();
		return response;
	};
}

describe("requestLog", () => {
	const app = bartok()
		.use(requestId({ from: "x-request-id" }))
		.use(requestLog({ format: "json" }))
		.get("/notes/{id}", (ctx) => {
			expectTypeOf(ctx.log).toEqualTypeOf<Logger>();
			ctx.log.info({ note: ctx.params.id }, "read");
			return json({ id: ctx.params.id });
		})
		.get("/missing", (ctx) => fail(ctx, "notFound", 404))
		.get("/throws", () => {
			throw new Error("boom");
		})
		.get("/left", () => {
			throw new RequestAbortedError();
		})
		.get("/health", logOptions(false), (ctx) => {
			ctx.log.info("asked");
			return text("ok");
		})
		.get("/quiet", logOptions("debug"), () => text("ok"))
		.get("/quiet-fails", logOptions("debug"), (ctx) => fail(ctx, "no", 409))
		.get("/quiet-left", logOptions("debug"), () => {
			throw new RequestAbortedError();
		})
		.get("/declines/{x}", () => NO_MATCH)
		.get("/declines{+rest}", () => text("second"));

	it("writes a line for a request, with the ID of the request", async () => {
		await client(app)("/notes/7", { "x-request-id": "r-1" });
		expect(parsed()).toEqual([
			{
				via: "info",
				level: "info",
				time: expect.any(Number),
				requestId: "r-1",
				note: "7",
				msg: "read",
			},
			{
				via: "info",
				level: "info",
				time: expect.any(Number),
				requestId: "r-1",
				method: "GET",
				path: "/notes/7",
				route: "/notes/{id}",
				status: 200,
				ms: expect.any(Number),
				msg: "request",
			},
		]);
	});

	it("has the level of the status", async () => {
		const get = client(app);
		await get("/missing");
		await get("/throws");
		expect(parsed().map((line) => [line.via, line.status])).toEqual([
			["warn", 404],
			["error", 500],
		]);
	});

	// The response that nobody receives is a 499, which is no failure of
	// the server nor a mistake of the client: its line is as one for a
	// request that went well.
	it("writes a request whose client disconnected as a 499, at the level of a request that went well", async () => {
		const get = client(app);
		await get("/left");
		expect(parsed().map((line) => [line.via, line.status])).toEqual([
			["info", 499],
		]);
		written = [];
		await get("/quiet-left");
		expect(written).toEqual([]);
	});

	it("writes none for a route that says so, which has its logger still", async () => {
		await client(app)("/health");
		expect(parsed().map((line) => line.msg)).toEqual(["asked"]);
	});

	it("writes at the level that a route says, where the request went well", async () => {
		const get = client(app);
		await get("/quiet");
		expect(written).toEqual([]);
		await get("/quiet-fails");
		expect(parsed().map((line) => [line.via, line.status])).toEqual([
			["warn", 409],
		]);
	});

	it("writes one line for a request that went on to another route", async () => {
		await client(app)("/declines/a");
		expect(parsed().map((line) => [line.route, line.status])).toEqual([
			["/declines{+rest}", 200],
		]);
	});

	it("writes a line for what no route takes only with onNoRoute", async () => {
		await client(app)("/nowhere");
		expect(written).toEqual([]);

		const all = bartok()
			.use(requestLog({ format: "json" }))
			.onNoRoute()
			.get("/", () => text("ok"));
		await client(all)("/nowhere");
		expect(
			parsed().map((line) => [line.via, line.path, line.route, line.status]),
		).toEqual([["warn", "/nowhere", undefined, 404]]);
	});

	it("leaves a request synchronous that is", () => {
		const handle = createFetchHandler(app.createHandler());
		expect(handle(new Request("http://x/quiet"))).not.toBeInstanceOf(Promise);
	});

	it("adds the fields that are asked for, from the context as it is at the end", async () => {
		const withUser = bartok()
			.use(
				requestLog({
					format: "json",
					fields: (ctx) => ({
						user: (ctx.user as { id: number } | undefined)?.id,
					}),
				}),
			)
			.derive("user", () => ({ id: 7 }))
			.get("/", () => text("ok"));
		await client(withUser)("/");
		expect(parsed()[0]).toEqual(expect.objectContaining({ user: 7 }));

		// With the later values named, a key is checked and is optional.
		written = [];
		const named = bartok()
			.use(
				requestLog<{ user: { id: number } }>({
					format: "json",
					fields: (ctx) => {
						expectTypeOf(ctx.user).toEqualTypeOf<{ id: number } | undefined>();
						// @ts-expect-error A key that was not named is a mistake.
						void ctx.usre;
						return { user: ctx.user?.id, path: ctx.request.path };
					},
				}),
			)
			.get("/early", () => text("ok"))
			.derive("user", () => ({ id: 7 }))
			.get("/", () => text("ok"));
		await client(named)("/");
		await client(named)("/early");
		expect(parsed().map((line) => [line.path, line.user])).toEqual([
			["/", 7],
			["/early", undefined],
		]);

		written = [];
		const broken = bartok()
			.use(
				requestLog({
					format: "json",
					fields: () => {
						throw new Error("no fields");
					},
				}),
			)
			.get("/", () => text("ok"));
		await client(broken)("/");
		expect(parsed()[0]).toEqual(
			expect.objectContaining({ status: 200, fieldsError: "Error: no fields" }),
		);
	});

	it("writes through another logger, of pino's shape", async () => {
		const calls: unknown[][] = [];
		const fake = (bound: object): Logger => ({
			debug: (...args: unknown[]) => void calls.push(["debug", bound, ...args]),
			info: (...args: unknown[]) => void calls.push(["info", bound, ...args]),
			warn: (...args: unknown[]) => void calls.push(["warn", bound, ...args]),
			error: (...args: unknown[]) => void calls.push(["error", bound, ...args]),
			child: (fields) => fake({ ...bound, ...fields }),
		});
		const other = bartok()
			.use(requestId({ generate: () => "made" }))
			.use(requestLog({ logger: fake({}) }))
			.get("/", () => text("ok"));
		await client(other)("/");
		expect(calls).toEqual([
			[
				"info",
				{ requestId: "made" },
				expect.objectContaining({ method: "GET", status: 200 }),
				"request",
			],
		]);
		expect(written).toEqual([]);
	});

	it("has the answer that the client gets where it is before a timeout", async () => {
		const slow = bartok()
			.use(requestLog({ format: "json" }))
			.use(timeout(20))
			.get("/", async () => {
				await sleep(60);
				return text("late");
			});
		const response = await client(slow)("/");
		expect(response.status).toBe(503);
		await sleep(80);
		expect(parsed().map((line) => line.status)).toEqual([503]);
	});
});

describe("logUnhandledError", () => {
	it("writes what was thrown through the logger of its request", async () => {
		const logger = consoleLogger({ format: "json" });
		const app = bartok()
			.use(requestId({ generate: () => "r-9" }))
			.use(requestLog({ logger }))
			.get("/", () => {
				throw new Error("boom");
			});
		await client(app, { onUnhandledError: logUnhandledError(logger) })("/");
		expect(parsed()).toEqual([
			expect.objectContaining({
				via: "error",
				requestId: "r-9",
				msg: "unhandled error",
				err: expect.objectContaining({ message: "boom" }),
			}),
			expect.objectContaining({ via: "error", requestId: "r-9", status: 500 }),
		]);
	});

	it("writes through the logger that it was given where a request has none", () => {
		const report = logUnhandledError(consoleLogger({ format: "json" }));
		report(new Error("while a body was sent"), undefined);
		report("not an error", { request: {} });
		expect(parsed().map((line) => [line.msg, line.err])).toEqual([
			["unhandled error", expect.objectContaining({ name: "Error" })],
			["unhandled error", "not an error"],
		]);
	});
});
