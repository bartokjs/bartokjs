// `tracing()` with a made-up API, which writes down what it is asked. What
// it does with OpenTelemetry itself is tested in `tests/integrations`.
import { beforeEach, describe, expect, it } from "vitest";
import { createFetchHandler } from "../adapter-fetch/index.ts";
import {
	bartok,
	NO_MATCH,
	RequestAbortedError,
	text,
	type BaseContext,
} from "../index.ts";
import {
	tracing,
	type TracingApi,
	type TracingAttributes,
	type TracingOptions,
	type TracingSpan,
} from "./index.ts";

interface FakeSpan extends TracingSpan {
	name: string;
	kind: number | undefined;
	attributes: TracingAttributes;
	parent: unknown;
	status: number | undefined;
	exceptions: unknown[];
	ended: number;
}

let spans: FakeSpan[];
let tracers: string[];
// The context is the span that is the active one, or what a carrier said.
let active: unknown;

function fakeSpan(name: string, parent?: unknown): FakeSpan {
	const span: FakeSpan = {
		name,
		kind: undefined,
		attributes: {},
		parent,
		status: undefined,
		exceptions: [],
		ended: 0,
		setAttribute(key, value) {
			span.attributes[key] = value;
		},
		setStatus(status) {
			span.status = status.code;
		},
		updateName(to) {
			span.name = to;
		},
		recordException(exception) {
			span.exceptions.push(exception);
		},
		end() {
			span.ended++;
		},
	};
	return span;
}

const api: TracingApi = {
	trace: {
		getTracer(name) {
			tracers.push(name);
			return {
				startSpan(spanName, options, context) {
					const span = fakeSpan(spanName, context);
					span.kind = options?.kind;
					Object.assign(span.attributes, options?.attributes);
					spans.push(span);
					return span;
				},
			};
		},
		getActiveSpan: () =>
			typeof active === "object" ? (active as FakeSpan) : undefined,
		setSpan: (_context, span: unknown) => span,
	},
	context: {
		active: () => active,
		// As a context manager without `AsyncLocalStorage` does: for what
		// runs before the function returns.
		with(context: unknown, fn: () => unknown) {
			const before = active;
			active = context;
			try {
				return fn();
			} finally {
				active = before;
			}
		},
	},
	propagation: {
		extract(context: unknown, carrier: unknown, getter) {
			const header = getter?.get(carrier, "traceparent");
			return typeof header === "string" ? `remote ${header}` : context;
		},
	},
};

beforeEach(() => {
	spans = [];
	tracers = [];
	active = undefined;
});

function asking(options?: TracingOptions) {
	const seen: unknown[] = [];
	const app = bartok()
		.get("/before", () => text("no span"))
		.use(tracing(api, options))
		.get("/books/{id}", (ctx) => {
			seen.push(active);
			return text(ctx.params.id);
		})
		.get("/later/{id}", async (ctx) => {
			await Promise.resolve();
			return text(ctx.params.id);
		})
		.get("/down", () => text("not now", { status: 503 }))
		.get("/missing", () => text("no", { status: 404 }))
		.get("/throws", () => {
			throw new TypeError("boom");
		})
		.get("/left", () => {
			throw new RequestAbortedError();
		})
		.get("/throws-a-string", () => {
			throw "a string";
		})
		.get("/twice", () => NO_MATCH)
		.get("/twice", () => text("the second"))
		.all("/anything", () => text("ok"));
	const handle = createFetchHandler(
		app.createHandler({ onUnhandledError() {} }),
	);
	const ask = async (path: string, init?: RequestInit) => {
		const response = await handle(new Request("http://x" + path, init));
		await response.text();
		return response.status;
	};
	return { ask, seen };
}

describe("a request without a span", () => {
	it("gets one, named after the route, with what is known of the request", async () => {
		const { ask, seen } = asking();
		expect(
			await ask("/books/7?secret=1", { headers: { "user-agent": "a test" } }),
		).toBe(200);

		expect(tracers).toEqual(["bartokjs"]);
		expect(spans).toHaveLength(1);
		const span = spans[0]!;
		expect(span.name).toBe("GET /books/{id}");
		expect(span.kind).toBe(1);
		expect(span.attributes).toEqual({
			"http.request.method": "GET",
			"http.response.status_code": 200,
			"http.route": "/books/{id}",
			"url.path": "/books/7",
			"url.scheme": "http",
			"user_agent.original": "a test",
		});
		expect(span.status).toBeUndefined();
		expect(span.exceptions).toEqual([]);
		expect(span.ended).toBe(1);
		// It was the active one for the handler, and is not after it.
		expect(seen).toEqual([span]);
		expect(active).toBeUndefined();
	});

	it("ends when a handler that takes its time has answered", async () => {
		const { ask } = asking();
		expect(await ask("/later/7")).toBe(200);
		expect(spans[0]).toMatchObject({ name: "GET /later/{id}", ended: 1 });
		expect(spans[0]!.attributes["http.response.status_code"]).toBe(200);
	});

	it("is under what the request's headers say", async () => {
		const { ask } = asking();
		await ask("/books/7", { headers: { traceparent: "00-abc" } });
		expect(spans[0]!.parent).toBe("remote 00-abc");
	});

	it("is an error from 500, and not below", async () => {
		const { ask } = asking();
		expect(await ask("/down")).toBe(503);
		expect(await ask("/missing")).toBe(404);

		expect(spans[0]!.status).toBe(2);
		expect(spans[0]!.attributes["error.type"]).toBe("503");
		expect(spans[1]!.status).toBeUndefined();
		expect(spans[1]!.attributes["error.type"]).toBeUndefined();
		expect(spans[1]!.attributes["http.response.status_code"]).toBe(404);
	});

	it("has what was thrown and not answered as its exception", async () => {
		const { ask } = asking();
		expect(await ask("/throws")).toBe(500);
		expect(await ask("/throws-a-string")).toBe(500);

		expect(spans[0]!.status).toBe(2);
		expect(spans[0]!.attributes["error.type"]).toBe("TypeError");
		expect(spans[0]!.exceptions).toHaveLength(1);
		expect(spans[0]!.exceptions[0]).toBeInstanceOf(TypeError);
		expect(spans[0]!.ended).toBe(1);

		expect(spans[1]!.attributes["error.type"]).toBe("500");
		expect(spans[1]!.exceptions).toEqual(["a string"]);
	});

	it("is no error, and has no exception, when the client disconnected", async () => {
		const { ask } = asking();
		expect(await ask("/left")).toBe(499);

		expect(spans[0]!.status).toBeUndefined();
		expect(spans[0]!.attributes["http.response.status_code"]).toBe(499);
		expect(spans[0]!.attributes["error.type"]).toBeUndefined();
		expect(spans[0]!.exceptions).toEqual([]);
		expect(spans[0]!.ended).toBe(1);
	});

	it("says `_OTHER` for a method that the conventions do not know", async () => {
		const { ask } = asking();
		expect(await ask("/anything", { method: "PURGE" })).toBe(200);
		expect(spans[0]!.name).toBe("HTTP /anything");
		expect(spans[0]!.attributes).toMatchObject({
			"http.request.method": "_OTHER",
			"http.request.method_original": "PURGE",
		});
	});

	it("has the attributes that the option adds, and the tracer that it names", async () => {
		const mine = api.trace.getTracer("mine");
		const { ask } = asking({
			tracer: mine,
			attributes: (ctx) => ({
				// Without its question mark, as the conventions have it.
				"url.query": ctx.request.queryString.slice(1),
				"not.there": undefined,
			}),
		});
		await ask("/books/7?page=2");
		expect(tracers).toEqual(["mine"]);
		expect(spans[0]!.attributes["url.query"]).toBe("page=2");
	});

	it("is ended for a route that declines, and the next route has another", async () => {
		const { ask } = asking();
		expect(await ask("/twice")).toBe(200);
		expect(spans.map((span) => [span.name, span.ended])).toEqual([
			["GET /twice", 1],
			["GET /twice", 1],
		]);
		expect(spans[0]!.attributes["http.response.status_code"]).toBeUndefined();
		expect(spans[1]!.attributes["http.response.status_code"]).toBe(200);
	});

	it("is not made for a route before the plugin", async () => {
		const { ask } = asking();
		expect(await ask("/before")).toBe(200);
		expect(spans).toEqual([]);
	});
});

describe("a request with a span that is the active one", () => {
	it("makes none: the span is named after the route, and is not ended", async () => {
		const { ask } = asking({ attributes: () => ({ tenant: "acme" }) });
		const given = fakeSpan("GET");
		active = given;
		expect(await ask("/books/7")).toBe(200);

		expect(spans).toEqual([]);
		expect(given.name).toBe("GET /books/{id}");
		// The rest is the platform's to say.
		expect(given.attributes).toEqual({
			"http.route": "/books/{id}",
			tenant: "acme",
		});
		expect(given.status).toBeUndefined();
		expect(given.ended).toBe(0);
	});

	it("has what was thrown as its exception", async () => {
		const { ask } = asking();
		const given = fakeSpan("GET");
		active = given;
		expect(await ask("/throws")).toBe(500);
		expect(given.exceptions).toHaveLength(1);
		expect(given.attributes["error.type"]).toBe("TypeError");
		expect(given.ended).toBe(0);
	});

	it('gets one under it with `span: "new"`', async () => {
		const { ask } = asking({ span: "new" });
		const given = fakeSpan("GET");
		active = given;
		expect(await ask("/books/7")).toBe(200);

		expect(given.name).toBe("GET");
		expect(spans).toHaveLength(1);
		expect(spans[0]).toMatchObject({
			name: "GET /books/{id}",
			parent: given,
			ended: 1,
		});
	});
});

describe("the types", () => {
	it("hold the app to what `attributes` reads of the context", () => {
		// Inside an app's `use()`, the function has the app's context.
		bartok()
			.derive("tenant", () => "acme")
			.use(tracing(api, { attributes: (ctx) => ({ tenant: ctx.tenant }) }));

		// Elsewhere it says the context, and the app must have it.
		const traced = tracing<BaseContext & { tenant: string }>(api, {
			attributes: (ctx) => ({ tenant: ctx.tenant }),
		});
		bartok()
			.derive("tenant", () => "acme")
			.use(traced);
		// @ts-expect-error: nothing provides `tenant`
		bartok().use(traced);

		// Without options it requires nothing.
		bartok().use(tracing(api));
	});
});
