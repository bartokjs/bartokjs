import type { ResolvedRoute } from "../composer.ts";
import { chain, type Chain } from "../http.ts";
import type { BaseContext, RequestHeaders } from "../request.ts";
import type { SerializedResponse } from "../response.ts";

/** Attributes of a span, by name. */
export type TracingAttributes = Record<
	string,
	string | number | boolean | undefined
>;

/** The part of an OpenTelemetry span that `tracing()` uses. */
export interface TracingSpan {
	setAttribute(key: string, value: string | number | boolean): unknown;
	setStatus(status: { code: number; message?: string }): unknown;
	updateName(name: string): unknown;
	recordException(exception: Error | string): unknown;
	end(): void;
}

/** The part of an OpenTelemetry tracer that `tracing()` uses. */
export interface TracingTracer {
	startSpan(
		name: string,
		options?: { kind?: number; attributes?: TracingAttributes },
		context?: any,
	): TracingSpan;
}

/**
 * The part of the OpenTelemetry API that `tracing()` uses. The API's
 * module implements it:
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
	 * Whether `tracing()` creates a span for each request.
	 *
	 * - `"auto"`: only when no span is active. An active span is treated as
	 *   the span that the platform created for the request, as the
	 *   `node:http` instrumentation and Deno do, and is renamed after the
	 *   route.
	 * - `"new"`: always, as a child of the active span, if any.
	 * @default "auto"
	 */
	span?: "auto" | "new";
	/**
	 * The tracer that creates the spans.
	 * @default `api.trace.getTracer("bartokjs")`
	 */
	tracer?: TracingTracer;
	/**
	 * Returns more attributes for a request's span, such as the user, the
	 * tenant, or the query string. Called when the request arrives.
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
 * Creates an OpenTelemetry span for every request of the routes after it.
 * The span is the active span while the request is handled, so the spans
 * that start in the meantime (a query, a `fetch`) are its children.
 *
 * ```ts
 * import * as api from "@opentelemetry/api";
 *
 * const app = bartok()
 * 	.use(tracing(api))
 * 	.get("/books/{id}", (ctx) => json(db.book(ctx.params.id)));
 * ```
 *
 * `tracing()` takes the OpenTelemetry API as its argument, and imports
 * nothing. The app must set OpenTelemetry up (a provider, an exporter, a
 * context manager, a propagator) before the first request.
 *
 * - The span is named after the route, `GET /books/{id}`, and not after
 *   the path, which is different for every request.
 * - The span joins the caller's trace, through the request's
 *   `traceparent` header, if a propagator is set up.
 * - The span has the attributes that the HTTP semantic conventions define
 *   for a server (the method, the path, the scheme, the route, the status
 *   code), and the client's `user-agent`. The query string is left out,
 *   because that is where secrets end up. `attributes` can add it.
 * - A status code from 500 up sets the span's status to error. An
 *   unhandled error is recorded as the span's exception.
 * - **The span ends when the response exists**, not when it has been sent.
 *   The time that a streamed body takes is not in the span, and the spans
 *   that such a body starts are not its children.
 *
 * By default, if a span is already active, `tracing()` creates none. See
 * `span`.
 */
export function tracing<Ctx extends BaseContext = BaseContext>(
	api: TracingApi,
	options: TracingOptions<Ctx> = {},
): Chain<{}, Ctx & { route?: ResolvedRoute }> {
	const { trace, context, propagation } = api;
	const tracer = options.tracer ?? trace.getTracer("bartokjs");
	const always = options.span === "new";
	const more = options.attributes;

	// The chain requires what `attributes` reads, in its type alone: an app
	// that uses it has to have that, and an app's `use()` gives a call
	// inside it the app's context.
	const built = chain<BaseContext & { route?: ResolvedRoute }>().use(
		(ctx, next) => {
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
		},
	);
	return built as unknown as Chain<{}, Ctx & { route?: ResolvedRoute }>;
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
