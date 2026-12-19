// Mutations: functions of the server that change something, and that the
// browser calls with a value.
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
import type { CallResult, ServerMutation } from "./call.ts";
import {
	isReroute,
	RedirectOutcome,
	RefusedOutcome,
	type Answer,
	type Redirect,
	type Refused,
} from "./outcome.ts";
import type { NamedFailure } from "./payload.ts";
import { FORMS_EXPORT, plainIssue } from "./server-form.ts";

// What a mutation's function may return in the place of what it gives.
type NoData = Redirect | Refused<any> | Answer | NoMatch | Rewrite;

type Returns<R> = Exclude<Awaited<R>, NoData>;

// A mutation on the server: what the plugin's name is put on.
interface Made {
	id: string;
	readonly mutation: true;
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
	const made: Made = Object.assign(
		(): never => {
			throw new Error(
				"A mutation was called on the server. It is the browser's to call: what the server needs of it is a function of its own, which the mutation calls too.",
			);
		},
		typeof first === "function"
			? { id: "", mutation: true as const, schema: undefined, handler: first }
			: { id: "", mutation: true as const, schema: first, handler: second! },
	);
	return made as unknown as ServerMutation<any, any>;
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
 * Runs a mutation with what a request has as its body.
 *
 * @param load Imports the mutation's module.
 * @param notFound The answer where the module has no such mutation.
 * @param report Told what the function threw.
 */
export async function called(
	load: () => Promise<unknown>,
	id: string,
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
		return { result: { ok: false, status: 500 } };
	}

	// The written routes are of another day than the module.
	if (made?.mutation !== true) return { answer: notFound() };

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
		return { result: { ok: false, status: 500 } };
	}
}

// What the browser sent: a value as devalue writes it, or nothing. An
// error by name for what cannot be read.
async function given(ctx: BaseContext): Promise<unknown> {
	const { request } = ctx;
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
