// Server forms: functions of the server that a form of a page is sent to.
import {
	BartokResponse,
	ErrorResponse,
	fail,
	type BaseContext,
	type NoMatch,
	type Rewrite,
	type StandardSchema,
} from "bartokjs";
import {
	collectFormData,
	FormDataLimitError,
	MultipartError,
} from "bartokjs/forms";
import {
	ACTION,
	type FormIssue,
	type FormResult,
	type ServerForm,
} from "./form.ts";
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
import { thrownOf } from "./thrown.ts";

// What a function of a server form may return in the place of data.
type NoData = Redirect | Refused<any> | Answer | NoMatch | Rewrite;

type DataOf<R> = Exclude<Awaited<R>, NoData | void>;
// One member of what it returns at a time: of nothing, nothing is made.
type RefusalOf<R> =
	Awaited<R> extends infer Returned
		? Returned extends Refused<infer Data> | RefusalResponse<number, infer Data>
			? Data
			: never
		: never;

// A server form on the server: what the plugin's name is put on.
interface Made extends ServerForm<any, any> {
	readonly schema: StandardSchema<any, any> | undefined;
	readonly handler: (ctx: any, input: any) => unknown;
	readonly keepValues: true | readonly string[] | undefined;
}

/** Options of every kind of server function. */
export interface ServerFunctionOptions {
	/**
	 * The function's ID, which the browser calls it by: letters, digits, `-`,
	 * and `_`. By default, it is a hash of the module's path and the
	 * variable's name, so renaming or moving either changes the ID, and the
	 * tabs that were open before the app was deployed can no longer call the
	 * function. An `id` stays the same.
	 *
	 * To keep the ID of a function that has none of its own, copy it from the
	 * generated routes file (`src/routes.gen.ts`), which lists every function
	 * with its ID.
	 *
	 * The ID must be unique in the app, and it is public. Like `keepUntil`, it
	 * must be written in the call itself, as a string literal.
	 */
	id?: string | undefined;
	/**
	 * Keeps the function in the build when no code in the browser uses it any
	 * more, for the tabs that were open before the app was deployed without
	 * it. By default, a build leaves out a function that nothing uses.
	 *
	 * The value is a date, `"YYYY-MM-DD"`. After that day (in UTC), the build
	 * and the development server print a warning as a reminder to delete the
	 * function. The function stays in the build until then.
	 *
	 * The plugin reads the option from the source code, so it must be written
	 * in the call itself, as a string literal.
	 */
	keepUntil?: string | undefined;
}

/** Options of `serverForm()`. */
export interface ServerFormOptions extends ServerFunctionOptions {
	/**
	 * Fields of a rejected or failed form that the page in the response gets
	 * back, so that the form that is rendered again has what was typed
	 * (`useForm()`'s `values`): `true` for all fields, or a list of field
	 * names. Only text fields are kept. A file is not sent back.
	 *
	 * By default, no field is kept. The kept values are written into the
	 * document, so they must not include a password.
	 *
	 * Only applies to a form that the browser submitted without a script. A
	 * form that a script submitted is still on the screen as it was filled
	 * in, and gets no values.
	 */
	keepValues?: boolean | readonly string[] | undefined;
}

/**
 * Creates a server form: a server function that a page's form is submitted
 * to, with or without a script in the browser.
 *
 * ```ts
 * const createProject = serverForm(NewProject, async (ctx, input) => {
 * 	const project = await projects.create(input);
 * 	return redirect(`/projects/${project.id}`);
 * });
 * ```
 *
 * A server form must be the value of a `const` at the top level of a
 * module, in any module of the app. The routes plugin finds it there and
 * names it, and the browser's copy of the module only has the name. A
 * component passes it to the renderer's `useForm()`, which returns the
 * props of the `<form>`.
 *
 * The function receives the request context, as the layouts above the
 * server form's module left it, and the form: a `FormData`, or the
 * schema's output. The schema (of any Standard Schema library) receives the
 * `FormData` itself, so it must accept a `FormData`. When the schema rejects
 * the form, the function is not called, and the page gets the schema's
 * issues (`issues`).
 *
 * The function runs after the hooks and the before-load functions of the
 * layouts above its module, before those of the levels further in, and
 * before the page's load functions. So the page in the response shows what
 * the function changed. The function's return value is the form's `data`.
 * `redirect()` redirects the browser, which is the usual response to a form
 * that changed something. `refused(status, data)` rejects the form. The
 * page then has that status, and the form has the data as its `error`.
 *
 * A form can be submitted from any page under the layouts above the server
 * form's module. Only those layouts guard the server form, whichever of
 * their pages it is submitted from. A level further in, which can refuse
 * the page, has not run when the function runs. A server form in a page's
 * own module is behind everything that the page is behind. A module outside
 * the pages folder counts as a module of that folder itself.
 */
export function serverForm<Ctx, R>(
	handler: (ctx: Ctx, form: FormData) => R,
	options?: ServerFormOptions,
): ServerForm<DataOf<R>, RefusalOf<R>>;
export function serverForm<Ctx, Output, R>(
	schema: StandardSchema<any, Output>,
	handler: (ctx: Ctx, input: Output) => R,
	options?: ServerFormOptions,
): ServerForm<DataOf<R>, RefusalOf<R>>;
export function serverForm(
	first: StandardSchema<any, any> | ((ctx: any, input: any) => unknown),
	second?: ((ctx: any, input: any) => unknown) | ServerFormOptions,
	third?: ServerFormOptions,
): ServerForm<any, any> {
	// Not by what is a function: a schema of ArkType is one.
	const plain = !("~standard" in first);
	const options = (plain ? second : third) as ServerFormOptions | undefined;
	const made: Made = {
		id: "",
		schema: plain ? undefined : first,
		handler: (plain ? first : second) as Made["handler"],
		keepValues: options?.keepValues || undefined,
	};
	return made;
}

/**
 * Name of the export that the routes plugin adds to a module with server
 * forms, on the server. The export has each server form by its name.
 */
export const FORMS_EXPORT = "__bartokPagesForms";

/** Server forms that a page's forms can be submitted to. */
export interface FormTable {
	/** Functions that import a server form's module, by the form's name. */
	readonly load: Readonly<Record<string, () => Promise<unknown>>>;
	/**
	 * The page's level before which a server form runs, by the form's name.
	 * The server form runs after the hooks and the before-load functions of
	 * the levels outside that level. A server form that is not listed runs
	 * after those of every level, including the page's own.
	 */
	readonly levels: Readonly<Record<string, number>>;
}

/**
 * Creates the table of a page's server forms, for `page()`: a function that
 * imports each server form's module, by its name. The generated routes give
 * every page the server forms whose layouts it is under, each with the
 * number of those layouts as its level.
 */
export function forms(
	load: Readonly<Record<string, () => Promise<unknown>>>,
	levels: Readonly<Record<string, number>> = {},
): FormTable {
	return { load, levels };
}

/**
 * Returns the level before which the server form that a request names runs.
 * Returns `Infinity` for a server form that runs after every level, and for
 * a request without a name or with a name that is not in the table.
 */
export function levelOf(table: FormTable, id: string | null): number {
	// Not one of the object's own: a name like `constructor` is no form.
	return id !== null && Object.hasOwn(table.levels, id)
		? table.levels[id]!
		: Infinity;
}

const ACCEPTED: readonly string[] = [
	"multipart/form-data",
	"application/x-www-form-urlencoded",
];

/**
 * Reads a request's form body, as Bartok's `parseFormData()` does, with its
 * limits. Returns the form, or the named error that the plugin responds
 * with (for a body that is not a form, or that is too large).
 */
export async function readForm(ctx: BaseContext): Promise<unknown> {
	try {
		return (await collectFormData(ctx.request, {})).form;
	} catch (error) {
		if (error instanceof FormDataLimitError) {
			return fail(ctx, "payloadTooLarge", 413, {
				maxSize: error.max,
				limit: error.limit,
			});
		}

		if (error instanceof MultipartError) {
			return error.code === "contentType"
				? fail(ctx, "unsupportedMediaType", 415, { accepted: ACCEPTED })
				: fail(ctx, "invalidFormData", 400, { reason: error.code });
		}

		throw error;
	}
}

/** Result of a request for a server form. */
export type Submitted =
	// The page goes on, and is told.
	| { form: FormResult }
	// The function redirected.
	| { redirect: RedirectOutcome }
	// The answer, as it is: no such form here, or a response of the
	// function's own.
	| { answer: unknown };

/**
 * Runs the server form that a request names, with the request's form.
 *
 * @param read Reads the form (`readForm()`). A response that it returns in
 * place of a `FormData` is the result's `answer`.
 * @param report Called with the error when the function or its module
 * throws.
 * @param document Whether the response is a document. A form that was
 * rejected or failed then gets the values that its server form keeps
 * (`keepValues`).
 */
export async function submit(
	table: FormTable,
	ctx: { request: { queryString: string } },
	read: () => Promise<unknown>,
	notFound: () => unknown,
	report: (error: unknown) => void,
	document = false,
): Promise<Submitted> {
	const id = actionOfRequest(ctx);
	const load = id === null ? undefined : table.load[id];
	// Not one of the object's own: a name like `constructor` is no form.
	if (id === null || !load || !Object.hasOwn(table.load, id)) {
		return { answer: notFound() };
	}

	let made: Made | undefined;
	try {
		const module = (await load()) as Record<string, unknown>;
		made = (module[FORMS_EXPORT] as Record<string, Made> | undefined)?.[id];
	} catch (error) {
		report(error);
		return { form: threw(id, error) };
	}

	// The written routes are of another day than the module.
	if (!made) return { answer: notFound() };

	// A form for nothing is not read.
	const body = await read();
	if (body instanceof BartokResponse) return { answer: body };

	const done = await run(made, id, ctx, body, notFound, report);
	const keep = made.keepValues;
	if (document && keep && "form" in done && !done.form.ok) {
		const values: [string, string][] = [];
		for (const [name, value] of body as FormData) {
			if (typeof value === "string" && (keep === true || keep.includes(name))) {
				values.push([name, value]);
			}
		}

		if (values.length > 0) done.form.values = values;
	}

	return done;
}

// Gives a form to the function of its server form, and says what became
// of it.
async function run(
	made: Made,
	id: string,
	ctx: unknown,
	body: unknown,
	notFound: () => unknown,
	report: (error: unknown) => void,
): Promise<Submitted> {
	try {
		let input: unknown = body;
		if (made.schema) {
			const result = await made.schema["~standard"].validate(input);
			if (result.issues) {
				return {
					form: {
						id,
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
				form: { id, ok: false, status: value.status, data: value.data },
			};
		}

		if (value instanceof ErrorResponse) {
			// An error with a name, as `fail()` makes it.
			const data: NamedFailure = {
				name: value.error as string,
				details: value.details,
			};
			return { form: { id, ok: false, status: value.status, data } };
		}

		// A response of its own, a redirect among them. A form goes to no
		// other route: `NO_MATCH` and a rewrite are a form that is not here.
		if (value instanceof BartokResponse) return { answer: value };
		if (isReroute(value)) return { answer: notFound() };

		const form: FormResult = { id, ok: true, status: 200 };
		if (value !== undefined) form.data = value;
		return { form };
	} catch (error) {
		report(error);
		return { form: threw(id, error) };
	}
}

/** Returns the name of the server form that a request names, or `null`. */
export function actionOfRequest(ctx: {
	request: { queryString: string };
}): string | null {
	return new URLSearchParams(ctx.request.queryString).get(ACTION);
}

// An issue as it can be written into a payload: a key that is a symbol
// has no place there.
export function plainIssue(issue: {
	readonly message: string;
	readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[];
}): FormIssue {
	if (!issue.path) return { message: issue.message };

	return {
		message: issue.message,
		path: issue.path.map((segment) => {
			const key =
				typeof segment === "object" && segment !== null ? segment.key : segment;
			return typeof key === "number" ? key : String(key);
		}),
	};
}

// What became of a form whose function threw: a 500, and in development
// what was thrown, for the browser to show over the page.
function threw(id: string, error: unknown): FormResult {
	const form: FormResult = { id, ok: false, status: 500 };
	const thrown = thrownOf(error);
	if (thrown) form.thrown = thrown;
	return form;
}
