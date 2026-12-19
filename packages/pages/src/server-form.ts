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
} from "bartokjs/multipart";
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
import { thrownOf } from "./thrown.ts";

// What a function of a server form may return in the place of data.
type NoData = Redirect | Refused<any> | Answer | NoMatch | Rewrite;

type DataOf<R> = Exclude<Awaited<R>, NoData | void>;
// One member of what it returns at a time: of nothing, nothing is made.
type RefusalOf<R> =
	Awaited<R> extends infer Returned
		? Returned extends Refused<infer Data>
			? Data
			: never
		: never;

// A server form on the server: what the plugin's name is put on.
interface Made extends ServerForm<any, any> {
	readonly schema: StandardSchema<any, any> | undefined;
	readonly handler: (ctx: any, input: any) => unknown;
	readonly keepValues: true | readonly string[] | undefined;
}

/** What a server form can be told. */
export interface ServerFormOptions {
	/**
	 * Which fields of a form that was not taken are given back to the page
	 * that answers it, so that the form which is rendered again has what was
	 * typed (`useForm()`'s `values`): all of them, or those of these names.
	 * Fields of text alone: a file is not sent back.
	 *
	 * None, unless this says so: what is given back is written into the
	 * document, where a password has no place.
	 *
	 * It is for a form that the browser sent by itself. One that a script
	 * sent is still on the screen as it was filled in, and is given none.
	 */
	keepValues?: boolean | readonly string[] | undefined;
}

/**
 * Makes a server form: a function of the server that a form of a page is
 * sent to, with or without scripts in the browser.
 *
 * ```ts
 * const createProject = serverForm(NewProject, async (ctx, input) => {
 * 	const project = await projects.create(input);
 * 	return redirect(`/projects/${project.id}`);
 * });
 * ```
 *
 * It is the value of a `const` at the top of a module, any module of the
 * app: the plugin for the routes finds it there, names it, and leaves only
 * the name in what the browser is given. A component takes it with the
 * `useForm()` of its renderer, for what a `<form>` needs.
 *
 * The function is given the context of the request, as the layouts above
 * the server form's module made it, and the form: a `FormData`, or what
 * the schema made of it. A schema (of Standard Schema) is given the `FormData`
 * itself, so it is one that takes a form. A form that it finds something
 * wrong with does not reach the function, and the page is told what was
 * found (`issues`).
 *
 * The function runs after the hooks and the before-loads of the layouts
 * above its module, before those of the levels further in, and before the
 * page's loads: so the page that is shown afterwards is made of what the
 * function left. What it returns is the form's `data`. `redirect()`
 * sends the browser on, which is what follows a form that changed
 * something. `refused(status, data)` is a form that was not taken: the
 * page has that status, and the form the data as its `error`.
 *
 * A form can be sent from a page that is under the layouts above the
 * module of the server form, and what guards it is those layouts, whichever
 * of their pages it is sent from: a level further in, which may refuse the
 * page, has not run when the function does. A server form in a page's own
 * module is behind everything that the page is. A module outside the
 * folder of the pages counts as one of that folder itself.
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
	const plain = typeof first === "function";
	const options = (plain ? second : third) as ServerFormOptions | undefined;
	const made: Made = {
		id: "",
		schema: plain ? undefined : first,
		handler: plain ? first : (second as Made["handler"]),
		keepValues: options?.keepValues || undefined,
	};
	return made;
}

/**
 * The export that the plugin for the routes adds to a module with server
 * forms, on the server: each of them by its name.
 */
export const FORMS_EXPORT = "__bartokPagesForms";

/** The server forms that a page's forms can be sent to. */
export interface FormTable {
	/** What imports the module of a server form, by the form's name. */
	readonly load: Readonly<Record<string, () => Promise<unknown>>>;
	/**
	 * The level of the page before which a server form runs, by the form's
	 * name: after the hooks and the before-loads of the levels outside that
	 * one. A form that is not named runs after those of every level, the
	 * page's own too.
	 */
	readonly levels: Readonly<Record<string, number>>;
}

/**
 * The server forms of a page, for `page()`: what imports the module of
 * each, by its name. The written routes give every page the ones that it
 * is under the layouts of, each with the number of those layouts as its
 * level.
 */
export function forms(
	load: Readonly<Record<string, () => Promise<unknown>>>,
	levels: Readonly<Record<string, number>> = {},
): FormTable {
	return { load, levels };
}

/**
 * The level before which the server form that a request names runs, or
 * `Infinity` for one that runs after every level, as a name that the table
 * does not have does (it is not found there).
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
 * Reads the form that a request has as its body, as `parseFormData()` of
 * Bartok does, with its limits: the form, or the error by name that the
 * plugin answers with (a body that is no form, or too large a one).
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

/** What became of a request for a server form. */
export type Submitted =
	// The page goes on, and is told.
	| { form: FormResult }
	// The function redirected.
	| { redirect: RedirectOutcome }
	// The answer, as it is: no such form here, or a response of the
	// function's own.
	| { answer: unknown };

/**
 * Runs the server form that a request names, with the form that the
 * request has.
 *
 * @param read Reads the form (`readForm()`). What it gives that is no
 * `FormData` is the answer.
 * @param report Told what the function threw.
 * @param document Whether a document answers: then a form that was not
 * taken has the values that its server form keeps (`keepValues`).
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
		if (value instanceof RefusedOutcome) {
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

/** The name of the server form that a request is for, if it names one. */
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
