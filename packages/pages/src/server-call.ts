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
import { parse } from "devalue";
import {
	CALL_INPUT,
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
import { thrownOf } from "./thrown.ts";
import { FORMS_EXPORT, plainIssue } from "./server-form.ts";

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
 * Makes a mutation: a function of the server that changes something, and
 * that the browser calls with a value.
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
 * It is the value of a `const` at the top of a module, any module of the
 * app: the plugin for the routes finds it there, names it, and leaves a
 * function that asks the server in what the browser is given.
 *
 * The function is given the context of the request, as the layouts above
 * the mutation's module made it, and what the schema (of Standard Schema)
 * made of what the browser sent. Without a schema it is given nothing:
 * what comes over the network has no type before something has checked
 * it. What the schema does not take does not reach the function.
 *
 * What it returns is what the call gives. `refused(status, data)` is a
 * call that was not taken: it is rejected in the browser, with a
 * `ServerCallError` that has the status and the data.
 *
 * What guards it is the layouts above its module, whose hooks and
 * before-loads run before it: it has an address of its own, under the
 * path that those layouts' pages share. A mutation in a page's own module
 * is behind everything that the page is. A module outside the folder of
 * the pages counts as one of that folder itself.
 *
 * On the server it is not to be called, and throws.
 */
export function serverMutation<Ctx, R>(
	handler: (ctx: Ctx) => R,
): ServerMutation<undefined, Returns<R>>;
export function serverMutation<Ctx, Input, Output, R>(
	schema: StandardSchema<Input, Output>,
	handler: (ctx: Ctx, input: Output) => R,
): ServerMutation<Input, Returns<R>>;
export function serverMutation(
	first: StandardSchema<any, any> | ((ctx: any, input?: any) => unknown),
	second?: (ctx: any, input?: any) => unknown,
): ServerMutation<any, any> {
	return make("mutation", first, second) as unknown as ServerMutation<any, any>;
}

/**
 * Makes a query: a function of the server that reads something, and that
 * the browser calls with a value.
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
 * It is written, guarded and called as a mutation is (`serverMutation()`),
 * and differs in how the server is asked: with a GET, at an address that
 * is one for what it is called with, so that an answer can be kept by a
 * cache, and be a file. So it changes nothing: it may be asked again, or
 * not at all.
 *
 * On the server it is not to be called, and throws.
 */
export function serverQuery<Ctx, R>(
	handler: (ctx: Ctx) => R,
): ServerQuery<undefined, Returns<R>>;
export function serverQuery<Ctx, Input, Output, R>(
	schema: StandardSchema<Input, Output>,
	handler: (ctx: Ctx, input: Output) => R,
): ServerQuery<Input, Returns<R>>;
export function serverQuery(
	first: StandardSchema<any, any> | ((ctx: any, input?: any) => unknown),
	second?: (ctx: any, input?: any) => unknown,
): ServerQuery<any, any> {
	return make("query", first, second) as unknown as ServerQuery<any, any>;
}

function make(
	kind: Made["kind"],
	first: StandardSchema<any, any> | ((ctx: any, input?: any) => unknown),
	second: ((ctx: any, input?: any) => unknown) | undefined,
): Made {
	const refuse = (): never => {
		throw new Error(
			`A ${kind} was called on the server, and only the browser can call one. Move what the server needs into a plain function, and call that function from the ${kind} too.`,
		);
	};
	return Object.assign(
		// Not `refuse` itself, which is also what `at` is.
		(): never => refuse(),
		typeof first === "function"
			? { id: "", kind, schema: undefined, handler: first, at: refuse }
			: { id: "", kind, schema: first, handler: second!, at: refuse },
	);
}

/** What became of a call. */
export type Called =
	// What the browser is told.
	| { result: CallResult }
	// The function redirected.
	| { redirect: RedirectOutcome }
	// The answer, as it is: no such function, or a response of its own.
	| { answer: unknown };

const MAX_SIZE = 1024 * 1024;

/**
 * Runs a mutation or a query with what a request has for it: as its body,
 * or, where a query is asked with a GET, in its query string.
 *
 * @param load Imports the function's module.
 * @param notFound The answer where the module has no such function.
 * @param report Told what the function threw.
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
		if (value instanceof RefusedOutcome) {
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

	// What a form of another site cannot say that it sends.
	const type = request.headers.get("content-type") ?? "";
	const end = type.indexOf(";");
	const media = (end < 0 ? type : type.slice(0, end)).trim().toLowerCase();
	if (media !== "application/json") {
		return fail(ctx, "unsupportedMediaType", 415, {
			accepted: ["application/json"],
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
 * What the browser is told of a call when something was thrown: a 500,
 * and in development what was thrown, to show it over the page.
 */
export function threw(error: unknown): CallResult {
	const thrown = thrownOf(error);
	return thrown
		? { ok: false, status: 500, thrown }
		: { ok: false, status: 500 };
}
