// What the server tells the browser of a page, and what both make of it.
// Nothing here knows of a renderer, of Bartok or of the DOM.
import type { FormResult } from "./form.ts";
import type { Thrown } from "./thrown.ts";

/**
 * Which build this is. A server and a client of different builds do not
 * understand each other, and the client then loads the page in full.
 *
 * The plugin for the routes defines it. Where it is not defined (a test, a
 * program that uses the library without the plugin) it is `"dev"`.
 */
export const BUILD_ID: string =
	(import.meta.env?.BARTOK_PAGES_BUILD_ID as string | undefined) ?? "dev";

/** A level that has no data, and what is shown in its place. */
export interface Failure {
	/** The level in whose place a boundary is shown. */
	level: number;
	status: number;
	data: unknown;
	/**
	 * In the browser alone: what a part of the page threw while it was
	 * rendered there. The server sends none.
	 */
	error?: unknown;
	/**
	 * In development alone: what was thrown on the server, where the
	 * failure is that something was. The browser shows it over the page. A
	 * boundary is not given it, since an app that was built has none.
	 */
	thrown?: Thrown;
}

/**
 * The `data` of a failure that was an error with a name: something of the
 * level returned `fail(ctx, name, status, details)`. The browser is given
 * both, so the details are what a visitor may see.
 */
export interface NamedFailure {
	name: string;
	details: unknown;
}

/** The data of a page, for every level that was loaded. */
export interface PagePayload {
	/**
	 * The build that answered. That the key is there is also how the answer
	 * of a data route is told from anything else that may come in its place:
	 * a header cannot say it, since a static host sets none.
	 */
	pages: string;
	/**
	 * The page that was rendered. It is not always the one that the path
	 * matches first: a level may have declined or rewritten.
	 */
	route: string | number;
	/** The parameters of that page's path. */
	params: Readonly<Record<string, string>>;
	/** The data of each level, from the outermost. */
	data: object[];
	/** The common part, as the levels left it. */
	common: object;
	failure?: Failure;
	/** What became of a form that the request sent, if it sent one. */
	form?: FormResult;
}

/** A redirect, in the place of the data of a page. */
export interface RedirectPayload {
	pages: string;
	redirect: string;
	status: number;
}

export type Payload = PagePayload | RedirectPayload;

/** Whether a value is what a data route answers with. */
export function isPayload(value: unknown): value is Payload {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { pages?: unknown }).pages === "string"
	);
}

/** What the path of a data route begins and ends with. */
export const DATA_PREFIX = "/_app/data";
export const DATA_SUFFIX = "/data.json";

/**
 * Where the data of a page is, from the page's path in a URL (not from its
 * pattern): `/foo` has it at `/_app/data/foo/data.json`, and `/` at
 * `/_app/data/data.json`. A name of its own and `.json` at its end, so that
 * it can also be a file next to the data of `/foo/bar`.
 *
 * Slashes at the end of the path are dropped.
 */
export function dataPath(pathname: string): string {
	let end = pathname.length;
	while (end > 0 && pathname[end - 1] === "/") end--;
	return DATA_PREFIX + pathname.slice(0, end) + DATA_SUFFIX;
}

/**
 * The path of the page that a request is for: the request's own, or, where
 * the browser asks for a page's data on its way to the page, the page's.
 * For a hook that goes by the path, in a layout's chain or in the app's
 * before the pages: the data of `/admin/users` is asked for at another
 * path than the page's, and what guards one should guard the other.
 *
 * A hook of a layout guards both without asking: it runs for the pages
 * under the layout, and for their data.
 *
 * @param request The request, of which the path is read as it is now
 * (after a rewrite).
 */
export function pagePathOf(request: { readonly path: string }): string {
	const { path } = request;
	if (!path.startsWith(DATA_PREFIX + "/") || !path.endsWith(DATA_SUFFIX)) {
		return path;
	}

	return path.slice(DATA_PREFIX.length, -DATA_SUFFIX.length) || "/";
}

/**
 * The props of a level: the common part, and the data of the level and of
 * the levels outside it.
 */
export function propsAt(payload: PagePayload, level: number): object {
	return Object.assign(
		{},
		payload.common,
		...payload.data.slice(0, level + 1),
	) as object;
}

/**
 * The payload of a page that nothing of the server gives data to: every
 * level has none, and the common part is what the levels say it is when
 * nobody sets it.
 *
 * @param levels The modules of the layouts, from the outermost, and the
 * page's.
 */
export function payloadWithoutData(
	route: string | number,
	params: Readonly<Record<string, string>>,
	levels: readonly { readonly common?: object }[],
): PagePayload {
	return {
		pages: BUILD_ID,
		route,
		params,
		data: levels.map(() => ({})),
		common: Object.assign({}, ...levels.map((level) => level.common)) as object,
	};
}
