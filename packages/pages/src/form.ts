// What a server form is to both sides: its name, what its function said,
// and the address that a form posts to. Nothing here knows of a renderer,
// of Bartok or of the DOM.

import type { Thrown } from "./thrown.ts";

/** The query parameter that names the server form a request is for. */
export const ACTION = "_action";

declare const DATA: unique symbol;

/**
 * A function of the server that a form is sent to: what `serverForm()`
 * returns. In the browser it is its name and nothing else.
 *
 * `Data` is what the function returns, and `Refusal` what it refuses with.
 */
export interface ServerForm<Data = unknown, Refusal = unknown> {
	/**
	 * Which form it is. The plugin for the routes says it, from the module
	 * and the name of the variable, on the server and in the browser.
	 */
	id: string;
	readonly [DATA]?: [Data, Refusal];
}

/** One thing that a server form's schema found wrong with a form. */
export interface FormIssue {
	readonly message: string;
	/** Where in the form, as keys from the outside in. */
	readonly path?: readonly (string | number)[];
}

/**
 * What became of a form that was sent, as the page is told: in its payload,
 * so a page that the server renders after a form has it, and the browser
 * that takes the page over has the same.
 */
export interface FormResult {
	/** The server form that it was sent to. */
	id: string;
	/** Whether the function returned. */
	ok: boolean;
	/** The status of a form that was refused. 200 for one that was not. */
	status: number;
	/** What the function returned, or what it refused with. */
	data?: unknown;
	/** What the schema found wrong, where it was that. */
	issues?: readonly FormIssue[];
	/**
	 * In development alone: what the function threw, which the browser shows
	 * over the page.
	 */
	thrown?: Thrown;
	/**
	 * What the form had in its fields of text, in a document that answers a
	 * form which was not taken: those that its server form says are kept
	 * (`keepValues`), in the order that they came. For the fields of the
	 * form that is rendered again, which would be empty otherwise.
	 */
	values?: readonly (readonly [name: string, value: string])[];
}

/**
 * What a form had in its fields when it was sent and not taken, for the
 * form that is shown after it: `defaultValue={values.get("email")}`.
 */
export interface FormValues {
	/** The value of a field, or of the first one of that name. */
	get(name: string): string | undefined;
	/** The values of every field of a name: boxes that were ticked. */
	getAll(name: string): string[];
}

const NO_VALUES: FormValues = { get: () => undefined, getAll: () => [] };

/**
 * The values of a form's result, to read by name. Of a form that was
 * taken, and of none, there are no values.
 */
export function formValues(result: FormResult | undefined): FormValues {
	const values = result?.values;
	if (!values || values.length === 0) return NO_VALUES;

	return {
		get: (name) => values.find((pair) => pair[0] === name)?.[1],
		getAll: (name) =>
			values.filter((pair) => pair[0] === name).map((pair) => pair[1]),
	};
}

/**
 * How the components of a page reach the forms: what became of the one
 * that was sent last, and the way to send one without loading a document.
 */
export interface Forms {
	/** What became of the form that was sent last on this page, if one was. */
	result(): FormResult | undefined;
	/** Whether a form is on its way to the server form of this name. */
	pending(id: string): boolean;
	/** Calls the listener when either changes. Returns what ends it. */
	subscribe(listener: () => void): () => void;
	/**
	 * Sends a form to a server form, at the page that is shown. The page is
	 * shown again with what its loads give after it, or the browser goes
	 * where the function redirected to.
	 *
	 * @param stay The page is as it was, but for what became of the form,
	 * where what comes back is not its data: a level that refused or failed
	 * after the form.
	 */
	submit(id: string, body: FormData, stay?: boolean): Promise<void>;
}

/** Forms that are sent nowhere: what the server renders a page with. */
export function stillForms(result: FormResult | undefined): Forms {
	return {
		result: () => result,
		pending: () => false,
		subscribe: () => () => {},
		submit: () => Promise.resolve(),
	};
}

/**
 * A URL without the name of a server form in its query: where a page is
 * that answered a form. The same on both sides, so that a page that the
 * browser takes over is where the server rendered it.
 */
export function withoutAction(url: string | URL): string {
	const next = new URL(url);
	if (!next.searchParams.has(ACTION)) return next.href;
	next.searchParams.delete(ACTION);
	return next.href;
}

/**
 * The address that a form for a server form posts to, from where the page
 * is: the page's own, with the name of the server form in its query.
 */
export function actionOf(url: string | URL, id: string): string {
	const next = new URL(url);
	next.searchParams.delete(ACTION);
	next.searchParams.set(ACTION, id);
	return next.pathname + next.search;
}
