import type { ResolvedRoute } from "../composer.ts";
import { compose } from "../http.ts";
import type { BaseContext, RequestHeaders } from "../request.ts";
import type { SerializedResponse } from "../response.ts";

/** What an attribute of a span may be. */
export type TracingAttributes = Record<
	string,
	string | number | boolean | undefined
>;

/** What is used of a span of OpenTelemetry. */
export interface TracingSpan {
	setAttribute(key: string, value: string | number | boolean): unknown;
	setStatus(status: { code: number; message?: string }): unknown;
	updateName(name: string): unknown;
	recordException(exception: Error | string): unknown;
	end(): void;
}

/** What is used of a tracer of OpenTelemetry. */
export interface TracingTracer {
	startSpan(
		name: string,
		options?: { kind?: number; attributes?: TracingAttributes },
		context?: any,
	): TracingSpan;
}

/**
 * What is used of the API of OpenTelemetry: the module itself is one.
 *
 * ```ts
 * import * as api from "@opentelemetry/api";
 * ```
 */
export interface TracingApi {
	trace: {
		getTracer(name: string, version?: string): TracingTracer;
		getActiveSpan(): TracingSpan | undefined;
		setSpan(context: any, span: any): any;
	};
	context: {
		active(): any;
		with(context: any, fn: () => any): any;
	};
	propagation: {
		extract(
			context: any,
			carrier: any,
			getter?: {
				keys(carrier: any): string[];
				get(carrier: any, key: string): undefined | string | string[];
			},
		): any;
	};
}

export interface TracingOptions<Ctx extends BaseContext = BaseContext> {
	/**
	 * Whether a request has a span of its own.
	 *
	 * - `"auto"`: only where no span is the active one. Where one is, it is
	 *   taken for the span that the platform made for the request, as the
	 *   instrumentation of `node:http` and Deno do, and it is named after
	 *   the route.
	 * - `"new"`: always, under the span that is the active one, if any.
	 * @default "auto"
	 */
	span?: "auto" | "new";
	/**
	 * The tracer that makes the spans.
	 * @default `api.trace.getTracer("@bartokjs/bartok")`
	 */
	tracer?: TracingTracer;
	/**
	 * More attributes for the span of a request: who asked, which tenant,
	 * the query string. Called when the request arrives.
	 */
	attributes?: (ctx: Ctx) => TracingAttributes | undefined;
}

// The methods that the conventions of OpenTelemetry know by name. Another
// one is `_OTHER`, so that a client cannot make names without end.
const METHODS = new Set([
	"CONNECT",
	"DELETE",
	"GET",
	"HEAD",
	"OPTIONS",
	"PATCH",
	"POST",
	"PUT",
	"TRACE",
]);

// `SpanKind.SERVER` and `SpanStatusCode.ERROR` of the API.
const SERVER = 1;
const ERROR = 2;

const getter = {
	keys: (headers: RequestHeaders) => [...headers.keys()],
	get: (headers: RequestHeaders, key: string) => headers.get(key) ?? undefined,
};

/**
 * A span of OpenTelemetry for every request of the routes after it, which
 * is the active one while the request is handled: the spans that are
 * started meanwhile (a query, a `fetch`) are under it.
 *
 * ```ts
 * import * as api from "@opentelemetry/api";
 *
 * const app = bartok()
 * 	.use(tracing(api))
 * 	.get("/books/{id}", (ctx) => json(db.book(ctx.params.id)));
 * ```
 *
 * It is given the API and imports nothing: setting OpenTelemetry up (a
 * provider, an exporter, a context manager, a propagator) is the app's,
 * before the first request.
 *
 * - The span is named after the route, `GET /books/{id}`, and not after
 *   the path, which is another for every request.
 * - It goes on the trace of the caller, by the `traceparent` of the
 *   request, where a propagator is set up.
 * - It has the attributes that the conventions for HTTP ask of a server
 *   (the method, the path, the scheme, the route, the status), and the
 *   client's `user-agent`. The query string is left out: it is where
 *   secrets are, and `attributes` adds it for who wants it.
 * - A status from 500 makes it an error, and what was thrown and not
 *   answered is recorded as its exception.
 * - **It ends when there is a response**, not when the response has been
 *   sent: the time that a body which is a stream takes is not in it, and
 *   what such a body starts is not under it.
 *
 * Where a span is the active one already, none is made: see `span`.
 */
export function tracing<Ctx extends BaseContext = BaseContext>(
	api: TracingApi,
	options: TracingOptions<Ctx> = {},
) {
	const { trace, context, propagation } = api;
	const tracer = options.tracer ?? trace.getTracer("@bartokjs/bartok");
	const always = options.span === "new";
	const more = options.attributes;

	return compose<BaseContext & { route?: ResolvedRoute }>().use((ctx, next) => {
		const { request } = ctx;
		const known = METHODS.has(request.method);
		const pattern = ctx.route?.pattern;
		const name =
			(known ? request.method : "HTTP") +
			(pattern === undefined ? "" : " " + pattern);

		// The span of the platform, which knows everything of the request
		// but its route, and ends it itself.
		const given = always ? undefined : trace.getActiveSpan();
		if (given) {
			if (pattern !== undefined) {
				given.updateName(name);
				given.setAttribute("http.route", pattern);
			}

			const added = more?.(ctx as unknown as Ctx);
			if (added) setAll(given, added);

			const rest = next();
			if (!isThenable(rest)) {
				recordThrown(given, rest);
				return rest;
			}

			return rest.then((response) => {
				recordThrown(given, response);
				return response;
			});
		}

		const parent = propagation.extract(
			context.active(),
			request.headers,
			getter,
		);
		const attributes: TracingAttributes = {
			"http.request.method": known ? request.method : "_OTHER",
			"url.path": request.originalPath,
			"url.scheme": request.scheme,
		};
		if (!known) attributes["http.request.method_original"] = request.method;
		if (pattern !== undefined) attributes["http.route"] = pattern;
		const agent = request.headers.get("user-agent");
		if (agent !== null) attributes["user_agent.original"] = agent;
		const added = more?.(ctx as unknown as Ctx);
		if (added) Object.assign(attributes, added);

		const span = tracer.startSpan(name, { kind: SERVER, attributes }, parent);

		let rest: ReturnType<typeof next>;
		try {
			rest = context.with(trace.setSpan(parent, span), next) as ReturnType<
				typeof next
			>;
		} catch (error) {
			span.end();
			throw error;
		}

		if (!isThenable(rest)) {
			finish(span, rest);
			return rest;
		}

		return rest.then(
			(response) => {
				finish(span, response);
				return response;
			},
			(error: unknown) => {
				// A route that declined: no response, and nothing went wrong.
				span.end();
				throw error;
			},
		);
	});
}

function finish(span: TracingSpan, response: SerializedResponse): void {
	const status = response.status;
	span.setAttribute("http.response.status_code", status);
	if (status >= 500) {
		span.setAttribute("error.type", String(status));
		span.setStatus({ code: ERROR });
	}

	recordThrown(span, response);
	span.end();
}

// What was thrown and not answered is the empty 500, which is marked.
function recordThrown(span: TracingSpan, response: SerializedResponse): void {
	const marked = response as { unhandled?: boolean; thrown?: unknown };
	if (marked.unhandled !== true) return;

	const thrown = marked.thrown;
	if (thrown instanceof Error) {
		span.setAttribute("error.type", thrown.name);
		span.recordException(thrown);
	} else {
		span.recordException(String(thrown));
	}
}

function setAll(span: TracingSpan, attributes: TracingAttributes): void {
	for (const key in attributes) {
		const value = attributes[key];
		if (value !== undefined) span.setAttribute(key, value);
	}
}

const isThenable = <T>(value: T | Promise<T>): value is Promise<T> =>
	typeof (value as { then?: unknown } | null | undefined)?.then === "function";
