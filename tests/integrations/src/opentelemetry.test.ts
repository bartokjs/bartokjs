// `tracing()` with OpenTelemetry itself: its API as it is, the tracer of
// its SDK, and its context manager for Node, which is what makes a span the
// active one for what a request starts.
import * as api from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import {
	BasicTracerProvider,
	InMemorySpanExporter,
	SimpleSpanProcessor,
	type ReadableSpan,
} from "@opentelemetry/sdk-trace-base";
import {
	bartok,
	BartokResponse,
	NO_MATCH,
	json,
	text,
	type BaseContext,
} from "@bartokjs/bartok";
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { requestLog, type Logger } from "@bartokjs/bartok/log";
import { tracing, type TracingApi } from "@bartokjs/bartok/tracing";
import { beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import { listen } from "./helpers.ts";

const exporter = new InMemorySpanExporter();
api.trace.setGlobalTracerProvider(
	new BasicTracerProvider({
		spanProcessors: [new SimpleSpanProcessor(exporter)],
	}),
);
api.context.setGlobalContextManager(
	new AsyncLocalStorageContextManager().enable(),
);

// What reads the W3C's `traceparent`.
api.propagation.setGlobalPropagator(new W3CTraceContextPropagator());

const tracer = api.trace.getTracer("the tests");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// What an instrumented driver does: a span under the active one.
async function query(name: string): Promise<void> {
	const span = tracer.startSpan(name);
	await sleep(1);
	span.end();
}

function asking(app: { createHandler(options?: object): unknown }) {
	const handle = createFetchHandler(
		app.createHandler({ onUnhandledError() {} }) as Parameters<
			typeof createFetchHandler
		>[0],
	);
	return async (path: string, init?: RequestInit): Promise<Response> =>
		handle(new Request(`http://localhost${path}`, init));
}

const spans = () => exporter.getFinishedSpans();
const named = (name: string): ReadableSpan => {
	const found = spans().filter((span) => span.name === name);
	expect(found.map((span) => span.name)).toEqual([name]);
	return found[0]!;
};

beforeEach(() => {
	exporter.reset();
});

it("the API of OpenTelemetry is what `tracing()` takes, as it is", () => {
	expectTypeOf(api).toExtend<TracingApi>();
});

describe("the span of a request", () => {
	const ask = asking(
		bartok()
			.use(tracing(api))
			.derive("user", async () => {
				await query("a query in a derive");
				return "someone";
			})
			.get("/books/{id}", async (ctx) => {
				await sleep(1);
				await query(`a query for ${ctx.params.id}`);
				return json({ id: ctx.params.id });
			})
			.get("/missing", () => text("no such thing", { status: 404 }))
			.get("/down", () => text("not now", { status: 503 }))
			.get("/throws", () => {
				throw new TypeError("boom");
			})
			.all("/anything", () => text("ok")),
	);

	it("is named after the route, and says what the conventions ask of a server", async () => {
		const response = await ask("/books/7?secret=1", {
			headers: { "user-agent": "a test" },
		});
		expect(response.status).toBe(200);

		const span = named("GET /books/{id}");
		expect(span.kind).toBe(api.SpanKind.SERVER);
		expect(span.ended).toBe(true);
		expect(span.status.code).toBe(api.SpanStatusCode.UNSET);
		// The query string is not among them.
		expect(span.attributes).toEqual({
			"http.request.method": "GET",
			"http.response.status_code": 200,
			"http.route": "/books/{id}",
			"url.path": "/books/7",
			"url.scheme": "http",
			"user_agent.original": "a test",
		});
		expect(span.instrumentationScope.name).toBe("@bartokjs/bartok");
	});

	it("is the active one for what the request starts, each request for its own", async () => {
		await Promise.all([ask("/books/1"), ask("/books/2")]);

		const requests = spans().filter((span) => span.name === "GET /books/{id}");
		expect(requests).toHaveLength(2);
		for (const id of ["1", "2"]) {
			const request = requests.find(
				(span) => span.attributes["url.path"] === `/books/${id}`,
			)!;
			const inside = named(`a query for ${id}`);
			expect(inside.parentSpanContext?.spanId).toBe(
				request.spanContext().spanId,
			);
			expect(inside.spanContext().traceId).toBe(request.spanContext().traceId);
		}

		// What a hook started is under its request too.
		const derived = spans().filter(
			(span) => span.name === "a query in a derive",
		);
		expect(
			derived.map((span) => span.parentSpanContext?.spanId).sort(),
		).toEqual(requests.map((span) => span.spanContext().spanId).sort());
	});

	it("goes on the trace of the caller, by its `traceparent`", async () => {
		await ask("/books/7", {
			headers: {
				traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
			},
		});

		const span = named("GET /books/{id}");
		expect(span.spanContext().traceId).toBe("0af7651916cd43dd8448eb211c80319c");
		expect(span.parentSpanContext?.spanId).toBe("b7ad6b7169203331");
		expect(named("a query for 7").spanContext().traceId).toBe(
			"0af7651916cd43dd8448eb211c80319c",
		);
	});

	it("is an error from 500 on, and not for what the client did", async () => {
		await ask("/missing");
		const missing = named("GET /missing");
		expect(missing.status.code).toBe(api.SpanStatusCode.UNSET);
		expect(missing.attributes["http.response.status_code"]).toBe(404);
		expect(missing.attributes["error.type"]).toBeUndefined();

		await ask("/down");
		const down = named("GET /down");
		expect(down.status.code).toBe(api.SpanStatusCode.ERROR);
		expect(down.attributes["error.type"]).toBe("503");
		expect(down.events).toEqual([]);
	});

	it("has what was thrown and not answered as its exception", async () => {
		const response = await ask("/throws");
		expect(response.status).toBe(500);

		const span = named("GET /throws");
		expect(span.status.code).toBe(api.SpanStatusCode.ERROR);
		expect(span.attributes["error.type"]).toBe("TypeError");
		expect(span.events.map((event) => event.name)).toEqual(["exception"]);
		expect(span.events[0]!.attributes).toMatchObject({
			"exception.type": "TypeError",
			"exception.message": "boom",
		});
		expect(span.ended).toBe(true);
	});

	it("has a method that the conventions do not know as `_OTHER`", async () => {
		await ask("/anything", { method: "PURGE" });

		const span = named("HTTP /anything");
		expect(span.attributes["http.request.method"]).toBe("_OTHER");
		expect(span.attributes["http.request.method_original"]).toBe("PURGE");
	});
});

describe("the options", () => {
	it("`attributes` adds to what a span says, the query string for one", async () => {
		const ask = asking(
			bartok()
				.decorate("tenant", "acme")
				.use(
					tracing<BaseContext & { tenant: string }>(api, {
						attributes: (ctx) => ({
							tenant: ctx.tenant,
							"url.query": ctx.request.queryString || undefined,
						}),
					}),
				)
				.get("/a", () => text("ok")),
		);

		await ask("/a?page=2");
		const span = named("GET /a");
		expect(span.attributes.tenant).toBe("acme");
		expect(span.attributes["url.query"]).toMatch(/page=2$/);

		exporter.reset();
		await ask("/a");
		expect(named("GET /a").attributes).not.toHaveProperty("url.query");
	});

	it("`tracer` is the one that makes the spans", async () => {
		const ask = asking(
			bartok()
				.use(tracing(api, { tracer: api.trace.getTracer("another") }))
				.get("/a", () => text("ok")),
		);

		await ask("/a");
		expect(named("GET /a").instrumentationScope.name).toBe("another");
	});
});

describe("where a span is the active one already", () => {
	// What the instrumentation of a platform does around a request: its
	// own span, which does not know the route.
	async function inside<T>(fn: () => Promise<T>): Promise<T> {
		const span = tracer.startSpan("GET", { kind: api.SpanKind.SERVER });
		try {
			return await api.context.with(
				api.trace.setSpan(api.context.active(), span),
				fn,
			);
		} finally {
			span.end();
		}
	}

	const routes = (how?: "auto" | "new") =>
		bartok()
			.use(tracing(api, { span: how }))
			.get("/books/{id}", async (ctx) => {
				await query(`a query for ${ctx.params.id}`);
				return text("a book");
			})
			.get("/throws", () => {
				throw new RangeError("boom");
			});

	it("none is made: that one is named after the route", async () => {
		const ask = asking(routes());
		await inside(() => ask("/books/7"));

		expect(
			spans()
				.map((span) => span.name)
				.sort(),
		).toEqual(["GET /books/{id}", "a query for 7"]);
		const given = named("GET /books/{id}");
		expect(given.attributes).toEqual({ "http.route": "/books/{id}" });
		expect(named("a query for 7").parentSpanContext?.spanId).toBe(
			given.spanContext().spanId,
		);
	});

	it("and has what was thrown as its exception; its status is the platform's to say", async () => {
		const ask = asking(routes());
		await inside(() => ask("/throws"));

		const given = named("GET /throws");
		expect(given.attributes["error.type"]).toBe("RangeError");
		expect(given.events.map((event) => event.name)).toEqual(["exception"]);
		expect(given.attributes).not.toHaveProperty("http.response.status_code");
	});

	it('with `span: "new"` a span is made under it', async () => {
		const ask = asking(routes("new"));
		await inside(() => ask("/books/7"));

		const outer = named("GET");
		const own = named("GET /books/{id}");
		expect(own.parentSpanContext?.spanId).toBe(outer.spanContext().spanId);
		expect(own.attributes["http.response.status_code"]).toBe(200);
		expect(named("a query for 7").parentSpanContext?.spanId).toBe(
			own.spanContext().spanId,
		);
	});
});

describe("what the readme says of it", () => {
	it("a line of the log has the IDs of the trace, where the log is after the tracing", async () => {
		const lines: Record<string, unknown>[] = [];
		const logger: Logger = {
			level: "info",
			debug: () => {},
			info: (fields: unknown) => void lines.push(fields as never),
			warn: (fields: unknown) => void lines.push(fields as never),
			error: (fields: unknown) => void lines.push(fields as never),
			child: () => logger,
		} as never;

		const ask = asking(
			bartok()
				.use(tracing(api))
				.use(
					requestLog({
						logger,
						fields: () => {
							const said = api.trace.getActiveSpan()?.spanContext();
							return said
								? { trace_id: said.traceId, span_id: said.spanId }
								: {};
						},
					}),
				)
				.get("/a", () => text("ok")),
		);

		await ask("/a");
		const span = named("GET /a");
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatchObject({
			trace_id: span.spanContext().traceId,
			span_id: span.spanContext().spanId,
		});
	});

	it("a route that is before the tracing has no span", async () => {
		const ask = asking(
			bartok()
				.get("/health", () => text("ok"))
				.use(tracing(api))
				.get("/a", () => text("ok")),
		);

		await ask("/health");
		expect(spans()).toEqual([]);
		await ask("/a");
		expect(spans().map((span) => span.name)).toEqual(["GET /a"]);
	});

	it("a route that declines has a span, and so has the route that answers", async () => {
		const ask = asking(
			bartok()
				.use(tracing(api))
				.get("/a", () => NO_MATCH)
				.get("/a", () => text("ok")),
		);

		expect((await ask("/a")).status).toBe(200);
		const ended = spans();
		expect(ended.map((span) => span.name)).toEqual(["GET /a", "GET /a"]);
		expect(ended[0]!.status.code).toBe(api.SpanStatusCode.UNSET);
		expect(ended[0]!.attributes).not.toHaveProperty(
			"http.response.status_code",
		);
		expect(ended[1]!.attributes["http.response.status_code"]).toBe(200);
	});

	it("the span has ended when a body that is a stream is read: what the body starts is not under it", async () => {
		const ask = asking(
			bartok()
				.use(tracing(api))
				.get(
					"/stream",
					() =>
						new BartokResponse(
							(async function* () {
								await query("a query of the body");
								yield new TextEncoder().encode("rows");
							})(),
						),
				),
		);

		const response = await ask("/stream");
		const request = named("GET /stream");
		expect(request.ended).toBe(true);

		expect(await response.text()).toBe("rows");
		expect(named("a query of the body").parentSpanContext).toBeUndefined();
	});
});

describe("on a server", () => {
	it("the spans of a request are one trace, with the caller's", async () => {
		const { origin } = await listen(() =>
			bartok()
				.use(tracing(api))
				.get("/books/{id}", async (ctx) => {
					await query(`a query for ${ctx.params.id}`);
					return json({ id: ctx.params.id });
				}),
		);

		const response = await fetch(`${origin}/books/7`, {
			headers: {
				traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
			},
		});
		expect(await response.json()).toEqual({ id: "7" });

		const request = named("GET /books/{id}");
		const inside = named("a query for 7");
		expect(request.spanContext().traceId).toBe(
			"4bf92f3577b34da6a3ce929d0e0e4736",
		);
		expect(request.parentSpanContext?.spanId).toBe("00f067aa0ba902b7");
		expect(inside.parentSpanContext?.spanId).toBe(request.spanContext().spanId);
		expect(request.attributes["http.response.status_code"]).toBe(200);
	});
});
