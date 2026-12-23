// What a server form is to both sides: its name, what its function said,
// and the address that a form posts to. Nothing here knows of a renderer,
// of Bartok or of the DOM.

import type { Thrown } from "./thrown.ts";

/** The query parameter that names the server form a request is for. */
export const ACTION = "_action";

declare const DATA: unique symbol;

/**
 * A server form, as `serverForm()` returns it: a server function that a
 * form is submitted to. In the browser, a server form only has its name.
 *
 * `Data` is the function's return value, and `Refusal` is the data that it
 * refuses with.
 */
export interface ServerForm<Data = unknown, Refusal = unknown> {
	/**
	 * The server form's name. The routes plugin sets it from the module's
	 * path and the variable's name, on the server and in the browser.
	 */
	id: string;
	readonly [DATA]?: [Data, Refusal];
}

/** An issue that a server form's schema reported for a form. */
export interface FormIssue {
	readonly message: string;
	/** The issue's location in the form, as keys from the outermost inward. */
	readonly path?: readonly (string | number)[];
}

/**
 * Result of a submitted form, in the page's payload. A page that the server
 * renders after a form has the result, and the browser that hydrates the
 * page has the same result.
 */
export interface FormResult {
	/** The name of the server form that the form was submitted to. */
	id: string;
	/** Whether the function returned. */
	ok: boolean;
	/**
	 * The status code of a form that was rejected or failed, and 200 for an
	 * accepted form.
	 */
	status: number;
	/** The function's return value, or the data that it refused with. */
	data?: unknown;
	/** The issues that the schema reported, when it rejected the form. */
	issues?: readonly FormIssue[];
	/**
	 * The value that the function threw, which the browser shows over the
	 * page. Only in development.
	 */
	thrown?: Thrown;
	/**
	 * Values of the form's text fields, in a document that responds to a
	 * form that was rejected or failed. Only the fields that the server form
	 * keeps (`keepValues`) are included, in the order that they were sent.
	 * The form that is rendered again uses them for its fields, which are
	 * empty otherwise.
	 */
	values?: readonly (readonly [name: string, value: string])[];
}

/**
 * Field values of a form that was rejected or failed, for the form that is
 * shown after it: `defaultValue={values.get("email")}`.
 */
export interface FormValues {
	/**
	 * Returns the value of the field with the name, or of the first one when
	 * several fields have the name.
	 */
	get(name: string): string | undefined;
	/**
	 * Returns the values of every field with the name, such as the checked
	 * checkboxes.
	 */
	getAll(name: string): string[];
}

const NO_VALUES: FormValues = { get: () => undefined, getAll: () => [] };

/**
 * Returns the field values of a form's result, to read by name. Without a
 * result, and for an accepted form, there are no values.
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
 * The forms of a page, as its components reach them: the result of the
 * last submitted form, and a way to submit a form without a full page load.
 */
export interface Forms {
	/** Returns the result of the last form submitted on this page, if any. */
	result(): FormResult | undefined;
	/** Returns whether a form is being submitted to the named server form. */
	pending(id: string): boolean;
	/**
	 * Calls the listener when the result or a pending submission changes.
	 * Returns a function that unsubscribes.
	 */
	subscribe(listener: () => void): () => void;
	/**
	 * Submits a form to a server form, from the page that is shown. The page
	 * is then shown again with the data that its load functions return, or
	 * the browser navigates to where the function redirected.
	 *
	 * @param stay Keeps the page as it is, except for the form's result, when
	 * the response is not the page's data: a level that refused or failed
	 * after the form.
	 */
	submit(id: string, body: FormData, stay?: boolean): Promise<void>;
}

/** Returns forms that submit nothing, for the server to render a page with. */
export function stillForms(result: FormResult | undefined): Forms {
	return {
		result: () => result,
		pending: () => false,
		subscribe: () => () => {},
		submit: () => Promise.resolve(),
	};
}

/**
 * Returns the URL without a server form's name in its query string, which
 * is the URL of a page that responded to a form. Both sides use it, so that
 * the browser hydrates a page at the URL that the server rendered it for.
 */
export function withoutAction(url: string | URL): string {
	const next = new URL(url);
	if (!next.searchParams.has(ACTION)) return next.href;
	next.searchParams.delete(ACTION);
	return next.href;
}

/**
 * Returns the URL that a form posts to for a server form, from the page's
 * URL: the page's path and query string, with the server form's name added.
 */
export function actionOf(url: string | URL, id: string): string {
	const next = new URL(url);
	next.searchParams.delete(ACTION);
	next.searchParams.set(ACTION, id);
	return next.pathname + next.search;
}
