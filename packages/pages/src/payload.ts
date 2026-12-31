// What the server tells the browser of a page, and what both make of it.
// Nothing here knows of a renderer, of Bartok or of the DOM.
import type { FormResult } from "./form.ts";
import type { Thrown } from "./thrown.ts";

/**
 * ID of the server's build. A server and a client of different builds are
 * incompatible, so the client then does a full page load.
 *
 * The routes plugin defines the ID, for the server only. Where the plugin
 * does not define it (in a test, or in a program that uses the library
 * without the plugin), the ID is `"dev"`.
 *
 * Browser code must not use it. The browser reads the ID from the document
 * (the payload, or the `BUILD_ID_NAME` tag). An ID in a script would change
 * the script's hash, and the hash of every script that imports it, with
 * each build.
 */
export const BUILD_ID: string =
	(import.meta.env?.BARTOK_PAGES_BUILD_ID as string | undefined) ?? "dev";

/**
 * Name of the `<meta>` tag that has the build ID in a document without a
 * payload.
 */
export const BUILD_ID_NAME = "bartok-pages-build";

/**
 * The `property` of the `<meta>` tag whose `nonce` is the nonce of the
 * document's content security policy. The name is Vite's
 * (`html.cspNonce`), whose client reads the same tag.
 */
export const NONCE_PROPERTY = "csp-nonce";

/**
 * What an app does with a page's URL that ends with a slash, as the option
 * `trailingSlash` of the routes plugin sets it: see `RoutesOptions`.
 */
export type TrailingSlash = "redirect" | "canonical";

/** The app's `trailingSlash`, which the routes plugin defines. */
export const TRAILING_SLASH: TrailingSlash | undefined =
	(import.meta.env?.BARTOK_PAGES_TRAILING_SLASH as
		| TrailingSlash
		| null
		| undefined) ?? undefined;

/** A level that has no data, and the boundary that is shown in its place. */
export interface Failure {
	/** The level in whose place a boundary is shown. */
	level: number;
	status: number;
	data: unknown;
	/**
	 * The value that a part of the page threw while the browser rendered it.
	 * Only in the browser. The server never sends one.
	 */
	error?: unknown;
	/**
	 * The value thrown on the server, when the failure is a thrown value.
	 * Only in development. The browser shows it over the page. A boundary
	 * does not receive it, since a built app does not have it.
	 */
	thrown?: Thrown;
}

/**
 * The `data` of a failure that was a named error, which a hook, a
 * before-load function, or a load function of the level returned with
 * `fail(ctx, name, status, details)`. The browser receives the name and the
 * details, so the details must be safe for a visitor to see.
 */
export interface NamedFailure {
	name: string;
	details: unknown;
}

/** A page's data, for every level that was loaded. */
export interface PagePayload {
	/**
	 * ID of the build that responded. The key also distinguishes a data
	 * route's response from any other response that can arrive in its place.
	 * A header cannot do that, since a static file host sets none.
	 */
	pages: string;
	/**
	 * The page that was rendered. It is not always the first page that the
	 * path matches, since a level can decline or rewrite the request.
	 */
	route: string | number;
	/** The parameters of the rendered page's path. */
	params: Readonly<Record<string, string>>;
	/**
	 * The path and the query string that the page was rendered for: the
	 * request's own, or a rewrite's target. The browser cannot know it from
	 * its address, since a host of files sends a document at other addresses
	 * than the one that it was written for, as it does with `404.html`. A
	 * document's payload always has it. A page's data has it after a rewrite
	 * alone, since the browser knows which page it asked the data of, and a
	 * payload that the browser makes itself has none: `renderedUrlOf()`
	 * then returns the page's own URL.
	 */
	rendered?: string;
	/** The data of each level, from the outermost. */
	data: object[];
	/** The common data, as the levels left it. */
	common: object;
	/**
	 * The level of the innermost load function of the server that set each
	 * value of the common data, for the values that such a load set. The
	 * browser merges what its own load functions set by it: a value of a
	 * level further in wins, on whichever side it was set.
	 */
	setAt?: Readonly<Record<string, number>>;
	failure?: Failure;
	/** Result of the form that the request submitted, if any. */
	form?: FormResult;
}

/** A redirect, in place of a page's data. */
export interface RedirectPayload {
	pages: string;
	redirect: string;
	status: number;
}

export type Payload = PagePayload | RedirectPayload;

/** Returns whether a value is a payload, the response of a data route. */
export function isPayload(value: unknown): value is Payload {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { pages?: unknown }).pages === "string"
	);
}

/** Prefix and suffix of a data route's path. */
export const DATA_PREFIX = "/_app/data";
export const DATA_SUFFIX = "/data.json";

/**
 * Name of the query parameter of a request for a page's data that names
 * the pages that declined the path in the browser, by their IDs, with
 * commas between them. The data route of such a page declines the request
 * in turn, so that the next page's data responds.
 */
export const DECLINED = "_declined";

/**
 * Returns the path of a page's data, from the page's path in a URL (not
 * from its pattern): `/foo` has its data at `/_app/data/foo/data.json`, and
 * `/` at `/_app/data/data.json`. The path ends with a file name of its own
 * and `.json`, so that the data can also be a file next to the data of
 * `/foo/bar`.
 *
 * Trailing slashes are removed from the page's path.
 */
export function dataPath(pathname: string): string {
	return DATA_PREFIX + withoutTrailingSlash(pathname) + DATA_SUFFIX;
}

/** Returns a path without the slashes at its end: `""` for `/`. */
export function withoutTrailingSlash(path: string): string {
	let end = path.length;
	while (end > 0 && path[end - 1] === "/") end--;
	return path.slice(0, end);
}

/**
 * Returns the path of the page that a request is for: the request's own
 * path, or the page's path for a request for the page's data. Use it in a
 * hook that depends on the path, in a layout's chain or in the app's chain
 * before the pages. The data of `/admin/users` is requested at another path
 * than the page's path, and a guard of the page should guard its data too.
 *
 * A layout's hook guards both without checking the path, because it runs
 * for the pages under the layout and for their data.
 *
 * For a call of a mutation or a query, it returns the function's own path
 * under `/_app/fn`: the URL of a call does not have the page's path.
 *
 * @param request The request. Its current path is read (after a rewrite).
 */
export function pagePathOf(request: { readonly path: string }): string {
	const { path } = request;
	if (!path.startsWith(DATA_PREFIX + "/") || !path.endsWith(DATA_SUFFIX)) {
		return path;
	}

	return path.slice(DATA_PREFIX.length, -DATA_SUFFIX.length) || "/";
}

/**
 * Returns the URL that a page was rendered for, without a fragment: the
 * payload's `rendered`, at the origin of the page's URL, or the page's URL
 * when the payload has none.
 *
 * @param url The page's URL, as the browser or the request has it.
 */
export function renderedUrlOf(
	payload: { readonly rendered?: string | undefined },
	url: string | URL,
): string {
	const at = new URL(url);
	at.hash = "";
	const { rendered } = payload;
	if (rendered !== undefined) {
		// Set by its parts, and not resolved: a path that begins with two
		// slashes would be another host's.
		const query = rendered.indexOf("?");
		at.pathname = query < 0 ? rendered : rendered.slice(0, query);
		at.search = query < 0 ? "" : rendered.slice(query);
	}

	return at.href;
}

/**
 * Returns a level's props: the common data, and the data of the level and
 * of the levels outside it.
 */
export function propsAt(payload: PagePayload, level: number): object {
	return Object.assign(
		{},
		payload.common,
		...payload.data.slice(0, level + 1),
	) as object;
}

/**
 * Returns the payload of a page that gets no data from the server. Every
 * level has empty data, and the common data has the defaults that the
 * levels' `common` exports declare.
 *
 * @param pages The build ID.
 * @param levels The layouts' modules, from the outermost, and the page's
 * module.
 */
export function payloadWithoutData(
	pages: string,
	route: string | number,
	params: Readonly<Record<string, string>>,
	levels: readonly { readonly common?: object }[],
): PagePayload {
	return {
		pages,
		route,
		params,
		data: levels.map(() => ({})),
		common: Object.assign({}, ...levels.map((level) => level.common)) as object,
	};
}
