// Mutations and queries: functions of the server that the browser calls
// with a value, to change something or to read something.
import {
	BartokResponse,
	ErrorResponse,
	fail,
	type BaseContext,
	type NoMatch,
	type Rewrite,
	type StandardSchema,
} from "bartokjs";
import { selfFetch } from "bartokjs/fetch";
import { parse } from "devalue";
import {
	ask,
	CALL_INPUT,
	CALL_TYPE,
	queryRequest,
	ServerCallError,
	type CallOptions,
	type CallResult,
	type ServerMutation,
	type ServerQuery,
} from "./call.ts";
import {
	isReroute,
	RedirectOutcome,
	RefusedOutcome,
	type Answer,
	type Redirect,
	type Refused,
} from "./outcome.ts";
import type { NamedFailure } from "./payload.ts";
import { RefusalResponse } from "./refusal.ts";
import { foundRequestContext } from "./request-context.ts";
import { thrownOf } from "./thrown.ts";
import {
	FORMS_EXPORT,
	plainIssue,
	type ServerFunctionOptions,
} from "./server-form.ts";

// What such a function may return in the place of what it gives.
type NoData = Redirect | Refused<any> | Answer | NoMatch | Rewrite;

type Returns<R> = Exclude<Awaited<R>, NoData>;

// One of them on the server: what the plugin's name is put on.
interface Made {
	id: string;
	readonly kind: "mutation" | "query";
	readonly schema: StandardSchema<any, any> | undefined;
	readonly handler: (ctx: any, input?: any) => unknown;
}

/**
 * Creates a mutation: a server function that changes something, and that
 * the browser calls with a value.
 *
 * ```ts
 * const rename = serverMutation(Rename, async (ctx: Ctx, input) => {
 * 	await projects.rename(ctx.params.org, input.id, input.name);
 * });
 *
 * // In the browser:
 * await rename({ id, name });
 * ```
 *
 * A mutation must be the value of a `const` at the top level of a module,
 * in any module of the app. The routes plugin finds it there and names it.
 * The browser's copy of the module has a function in its place that sends
 * a request to the server.
 *
 * The function receives the request context, as the layouts above the
 * mutation's module left it, and the schema's output for the value that
 * the browser sent. The schema can be of any Standard Schema library.
 * Without a schema, the function receives no value, since a value from the
 * network has no type until something validates it. A value that the
 * schema rejects does not reach the function.
 *
 * The function's return value is the call's result. `refused(status, data)`
 * rejects the call. The call's promise in the browser then rejects with a
 * `ServerCallError` that has the status code and the data.
 *
 * The layouts above the mutation's module guard it, and their hooks and
 * before-load functions run before it. The mutation has a URL of its own,
 * with its ID and without the page's path, so a hook of the app that checks
 * the path does not guard it. The path parameters of those layouts come from
 * the page that calls it. A mutation in a page's own module is behind
 * everything that the page is behind. A module outside the pages folder
 * counts as a module of that folder itself.
 *
 * Calling a mutation on the server throws.
 */
export function serverMutation<Ctx, R>(
	handler: (ctx: Ctx) => R,
	options?: ServerFunctionOptions,
): ServerMutation<undefined, Returns<R>>;
export function serverMutation<Ctx, Input, Output, R>(
	schema: StandardSchema<Input, Output>,
	handler: (ctx: Ctx, input: Output) => R,
	options?: ServerFunctionOptions,
): ServerMutation<Input, Returns<R>>;
export function serverMutation(
	first: StandardSchema<any, any> | ((ctx: any, input?: any) => unknown),
	second?: ((ctx: any, input?: any) => unknown) | ServerFunctionOptions,
): ServerMutation<any, any> {
	return make("mutation", first, second) as unknown as ServerMutation<any, any>;
}

/**
 * Creates a query: a server function that reads something, and that the
 * browser calls with a value.
 *
 * ```ts
 * const search = serverQuery(Search, (ctx: Ctx, input) =>
 * 	projects.search(ctx.params.org, input.text),
 * );
 *
 * // In the browser:
 * const found = await search({ text });
 * ```
 *
 * A query is written, guarded, and called as a mutation is
 * (`serverMutation()`). The difference is the request: a GET, at a URL that
 * is specific to the argument, so that a cache can store the response, and
 * the response can be a static file. So a query must not change anything,
 * since it can be requested again, or not at all.
 *
 * A query can be called on the server too, with a request context:
 * `search.run(ctx, { text })`. The call is then a request into the app
 * itself, without the network. A plain call on the server throws, unless
 * the app keeps its context where a query finds it (`asyncContext()` of
 * `@bartokjs/pages/async-context`).
 */
export function serverQuery<Ctx, R>(
	handler: (ctx: Ctx) => R,
	options?: ServerFunctionOptions,
): ServerQuery<undefined, Returns<R>>;
export function serverQuery<Ctx, Input, Output, R>(
	schema: StandardSchema<Input, Output>,
	handler: (ctx: Ctx, input: Output) => R,
	options?: ServerFunctionOptions,
): ServerQuery<Input, Returns<R>>;
export function serverQuery(
	first: StandardSchema<any, any> | ((ctx: any, input?: any) => unknown),
	second?: ((ctx: any, input?: any) => unknown) | ServerFunctionOptions,
): ServerQuery<any, any> {
	return make("query", first, second) as unknown as ServerQuery<any, any>;
}

function make(
	kind: Made["kind"],
	first: StandardSchema<any, any> | ((ctx: any, input?: any) => unknown),
	second: ((ctx: any, input?: any) => unknown) | object | undefined,
): Made {
	// Not by what is a function: a schema of ArkType is one.
	const given =
		"~standard" in first
			? { schema: first, handler: second as Made["handler"] }
			: { schema: undefined, handler: first };

	if (kind === "mutation") {
		const refuse = (): never => {
			throw new Error(
				"A mutation was called on the server, and only the browser can call one. Move what the server needs into a plain function, and call that function from the mutation too.",
			);
		};
		return Object.assign(
			// Not `refuse` itself, which is also what `at` is.
			(): never => refuse(),
			{ id: "", kind, ...given, at: refuse },
		);
	}

	const made: Made = Object.assign(
		// Without a context: the one that the app keeps for such a call.
		async (input?: unknown, options?: CallOptions) => {
			const ctx = foundRequestContext();
			if (!ctx) {
				throw new Error(
					"A query was called on the server without a request context. Call it as `query.run(c, input)` with the argument of a load function or of a before-load function, as `query.run(ctx, input)` with the context of a hook, or with `useRequestContext()` in a component. With `asyncContext()` of `@bartokjs/pages/async-context` before the pages, a plain call finds the context.",
				);
			}

			return sent(made, ctx, input, options);
		},
		{
			id: "",
			kind,
			...given,
			at: (): never => {
				throw new Error(
					"at() was called on the server, and only the browser can name the page of a call. On the server, a query takes its path parameters from the request context that run() is given.",
				);
			},
			run: async (
				from: BaseContext | { ctx?: BaseContext } | undefined,
				input?: unknown,
				options?: CallOptions,
			) => {
				// The context itself, or the argument of a load or of a
				// before-load, which has it.
				const ctx =
					from && !("request" in from) ? from.ctx : (from as BaseContext);
				if (!ctx) {
					throw new Error(
						"run() was called on the server without a request context. Pass the argument of a load function or of a before-load function, the context of a hook, or `useRequestContext()` in a component.",
					);
				}

				return sent(made, ctx, input, options);
			},
		},
	);
	return made;
}

// A query that the server calls: a request into the app, as the browser's
// half would send it, from the request that is being handled. So the
// query's own layouts guard it, whoever calls.
async function sent(
	made: Made,
	ctx: BaseContext,
	input: unknown,
	options: CallOptions = {},
): Promise<unknown> {
	if (made.id === "") {
		throw new Error(
			"A query was called on the server before the routes plugin named it. A query must be the value of a `const` at the top level of a module under the app's source folder.",
		);
	}

	// The parameters of the request that asks, which is the page that the
	// call is for. All of them: the query's route takes the ones of its own
	// path, and no module here knows which those are.
	const { params } = ctx as { params?: Readonly<Record<string, string>> };
	const has = params !== undefined && Object.keys(params).length > 0;
	const [url, init] = queryRequest(
		made.id,
		input,
		has ? JSON.stringify(params) : "",
		"",
	);

	// A request into the app is answered whatever its signal says, where a
	// request over the network is not sent, or is given up.
	const { signal } = options;
	signal?.throwIfAborted();

	const fetch = selfFetch(ctx);
	const here = ctx.request.toURL()?.href;
	const result = await ask(
		{
			// A redirect is the call's answer, as in a browser.
			fetch: (url, init) => fetch(url, { ...init, redirect: "manual" }),
			url: () => here ?? "http://localhost/",
			go() {},
		},
		url,
		init,
		// Nothing navigates on the server.
		{ ...options, stay: true },
		// The plain 404 of a path without a route. A query that refuses with
		// a 404 says so in an answer of its own.
		(status) =>
			status === 404
				? new Error(
						`The query ${made.id} has no route in this build. A build only has the routes of the server functions that the browser's code uses. Where only the server calls, call a plain function, and call that function from the query too.`,
					)
				: new ServerCallError(status),
	);
	signal?.throwIfAborted();
	return result;
}

/** Result of a call. */
export type Called =
	// What the browser is told.
	| { result: CallResult }
	// The function redirected.
	| { redirect: RedirectOutcome }
	// The answer, as it is: no such function, or a response of its own.
	| { answer: unknown };

const MAX_SIZE = 1024 * 1024;

/**
 * Runs a mutation or a query with the request's argument: from the body, or
 * from the query string for a query that is requested with a GET.
 *
 * @param load Imports the function's module.
 * @param notFound Returns the response for when the module has no such
 * function.
 * @param report Called with the error when the function or its module
 * throws.
 */
export async function called(
	load: () => Promise<unknown>,
	id: string,
	kind: "mutation" | "query",
	ctx: BaseContext,
	notFound: () => unknown,
	report: (error: unknown) => void,
): Promise<Called> {
	let made: Made | undefined;
	try {
		const module = (await load()) as Record<string, unknown>;
		made = (module[FORMS_EXPORT] as Record<string, Made> | undefined)?.[id];
	} catch (error) {
		report(error);
		return { result: threw(error) };
	}

	// The written routes are of another day than the module.
	if (made?.kind !== kind) return { answer: notFound() };

	try {
		let input: unknown;
		if (made.schema) {
			// A function that takes nothing reads nothing.
			const read = await given(ctx);
			if (read instanceof ErrorResponse) return { result: named(read) };

			const result = await made.schema["~standard"].validate(read);
			if (result.issues) {
				return {
					result: {
						ok: false,
						status: 422,
						issues: result.issues.map(plainIssue),
					},
				};
			}

			input = result.value;
		}

		const value = await made.handler(ctx, input);
		if (value instanceof RedirectOutcome) return { redirect: value };
		// Refused, by an outcome or by a response (`refusal()`).
		if (value instanceof RefusedOutcome || value instanceof RefusalResponse) {
			return {
				result: { ok: false, status: value.status, data: value.data },
			};
		}

		// An error with a name, as `fail()` makes it.
		if (value instanceof ErrorResponse) return { result: named(value) };
		// A response of its own, a redirect among them. A call goes to no
		// other route: `NO_MATCH` and a rewrite are a function that is not
		// here.
		if (value instanceof BartokResponse) return { answer: value };
		if (isReroute(value)) return { answer: notFound() };

		const result: CallResult = { ok: true };
		if (value !== undefined) result.data = value;
		return { result };
	} catch (error) {
		report(error);
		return { result: threw(error) };
	}
}

// What the browser sent: a value as devalue writes it, or nothing. An
// error by name for what cannot be read.
async function given(ctx: BaseContext): Promise<unknown> {
	const { request } = ctx;
	if (request.method !== "POST") {
		// A query that is asked with a GET has it in its address.
		const sent = new URLSearchParams(request.queryString).get(CALL_INPUT);
		if (sent === null || sent === "") return undefined;

		try {
			return parse(sent) as unknown;
		} catch {
			return fail(ctx, "invalidBody", 400, {
				contentType: "application/json",
			});
		}
	}

	let text;
	try {
		text = await request.text(MAX_SIZE);
	} catch (error) {
		// What a request throws for a body over the limit.
		if (error instanceof RangeError) {
			return fail(ctx, "payloadTooLarge", 413, { maxSize: MAX_SIZE });
		}

		throw error;
	}

	// Called with nothing.
	if (text === "") return undefined;

	// What a form of another site cannot say that it sends: the type that
	// the browser's half sends, or `application/json`, which it sent up to
	// 0.4.0 and a tab of an earlier deploy still does.
	const type = request.headers.get("content-type") ?? "";
	const end = type.indexOf(";");
	const media = (end < 0 ? type : type.slice(0, end)).trim().toLowerCase();
	if (media !== CALL_TYPE && media !== "application/json") {
		return fail(ctx, "unsupportedMediaType", 415, {
			accepted: [CALL_TYPE, "application/json"],
		});
	}

	try {
		return parse(text) as unknown;
	} catch {
		return fail(ctx, "invalidBody", 400, { contentType: media });
	}
}

function named(response: ErrorResponse<any, any, any>): CallResult {
	const data: NamedFailure = {
		name: response.error as string,
		details: response.details,
	};
	return { ok: false, status: response.status, data };
}

/**
 * Returns the result of a call that threw: the status code 500, and in
 * development the thrown value, which the browser shows over the page.
 */
export function threw(error: unknown): CallResult {
	const thrown = thrownOf(error);
	return thrown
		? { ok: false, status: 500, thrown }
		: { ok: false, status: 500 };
}
