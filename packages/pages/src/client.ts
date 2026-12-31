// The browser's side of pages: which page a URL is, its modules and its
// data. It knows of no renderer and reads nothing of the DOM: what it needs
// of the browser is given to it, so it runs in a test as it is.
import { parse } from "devalue";
import { LOADS, type LoadedPage } from "./call.ts";
import { ACTION } from "./form.ts";
import { MARKUP_REVIVERS } from "./markup.ts";
import {
	isReroute,
	LoadedOutcome,
	RedirectOutcome,
	RefusedOutcome,
} from "./outcome.ts";
import {
	dataPath,
	DECLINED,
	isPayload,
	payloadWithoutData,
	renderedUrlOf,
	TRAILING_SLASH,
	withoutTrailingSlash,
	type PagePayload,
	type Payload,
	type TrailingSlash,
} from "./payload.ts";

/** Exports of a layout's or a page's module that the client reads. */
export interface LevelModule {
	readonly default?: unknown;
	readonly Boundary?: unknown;
	readonly head?: unknown;
	readonly boundaryHead?: unknown;
	readonly common?: object;
	readonly load?: unknown;
	readonly clientLoad?: unknown;
	readonly beforeLoad?: unknown;
	readonly clientBeforeLoad?: unknown;
}

/**
 * The `fetch` in the argument of a load function or a before-load
 * function. Takes the same arguments as `fetch`.
 *
 * A URL without an origin is resolved against the page's URL, on both
 * sides. On the server, a request to the app's own origin is sent into the
 * app without the network (Bartok's `selfFetch()`), with the `Cookie`,
 * `Authorization`, and `Accept-Language` headers of the request that is
 * being handled, and a request to another origin goes to the real `fetch`.
 * In the browser, it is the browser's `fetch`, and a request without a
 * signal of its own is aborted when the page is not going to be shown.
 */
export type PageFetch = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

/**
 * Argument of a level's `load`, the load function that runs on either
 * side: on the server for a document, and in the browser for a navigation
 * and for a refetch. The browser hydrates a document with the data that
 * the server's run returned, and does not run the function again.
 *
 * The function returns the level's data, `loaded()`, `redirect()`,
 * `refused()`, `NO_MATCH`, or `rewrite()`. On the server, the data is
 * serialized into the document. In the browser, the component receives the
 * returned value as it is.
 */
export interface LoadContext<
	Params = Readonly<Record<string, string>>,
	Ctx = unknown,
	Locals = object,
	Services = object,
> {
	/** The page's path parameters. */
	params: Params;
	/** The page's URL. */
	url: URL;
	/**
	 * Signal that is aborted when the page is not going to be shown. On the
	 * server, the request's signal (`ctx.request.abortSignal`), which is
	 * `undefined` on a platform that does not report disconnects.
	 */
	signal: AbortSignal | undefined;
	/**
	 * A `fetch` that works the same on both sides: On the server, a request
	 * to the app itself is sent into the app without the network, with the
	 * visitor's cookies. The typed client accepts it as its `fetch`.
	 */
	fetch: PageFetch;
	/**
	 * The app's services, by their names: the request's on the server, and
	 * the browser's in the browser. It has the services that both sides
	 * have. See `serverServices` and `clientServices` of the routes plugin.
	 */
	services: Services;
	/**
	 * The request's context on the server, as the hooks of the level and
	 * of the layouts outside it left it, and `undefined` in the browser. A
	 * server query takes the whole argument, and then works on both sides:
	 * `search.run(c, input)`.
	 */
	ctx: Ctx | undefined;
	/**
	 * Values that the before-load functions of both sides (`beforeLoad`)
	 * returned: the level's own layout's, and those of the layouts outside
	 * it. They are the values of the side that the function runs on, and
	 * are not serialized.
	 */
	locals: Locals;
}

/**
 * Argument of a layout's `beforeLoad`, the before-load function that runs
 * on either side: on the server for a document, and in the browser for a
 * navigation and for a refetch. It runs before any `load`, after the
 * `beforeLoad`s of the outer layouts, and not again when the browser
 * hydrates a document.
 *
 * The function's return value is in the `locals` of the `beforeLoad`s
 * further in, and of every `load` from its own level inward. It can return
 * `redirect()`, `refused()`, which is a failure of its level, `NO_MATCH`,
 * and `rewrite()`.
 */
export interface BeforeLoadContext<
	Params = Readonly<Record<string, string>>,
	Ctx = unknown,
	Locals = object,
	Services = object,
> {
	/** The page's path parameters. */
	params: Params;
	/** The page's URL. */
	url: URL;
	/**
	 * Signal that is aborted when the page is not going to be shown. On the
	 * server, the request's signal (`ctx.request.abortSignal`), which is
	 * `undefined` on a platform that does not report disconnects.
	 */
	signal: AbortSignal | undefined;
	/**
	 * A `fetch` that works the same on both sides: On the server, a request
	 * to the app itself is sent into the app without the network, with the
	 * visitor's cookies. The typed client accepts it as its `fetch`.
	 */
	fetch: PageFetch;
	/**
	 * The app's services, by their names: the request's on the server, and
	 * the browser's in the browser. It has the services that both sides
	 * have. See `serverServices` and `clientServices` of the routes plugin.
	 */
	services: Services;
	/**
	 * The request's context on the server, as the layout's hooks left it,
	 * and `undefined` in the browser. A server query takes the whole
	 * argument, and then works on both sides: `me.run(c)`.
	 */
	ctx: Ctx | undefined;
	/** Values that the `beforeLoad`s of the outer layouts returned. */
	locals: Locals;
}

/**
 * Argument of a level's `clientLoad`, the browser's load function. The
 * function runs in the browser whenever a page is loaded, and, for the
 * page that the server rendered, once the browser has hydrated the page.
 *
 * The `clientLoad`'s return value replaces the server's data as the
 * level's data, so a level without a `clientLoad` behaves like a level
 * whose `clientLoad` returns `serverData()`. A `clientLoad` can return
 * `redirect()` and `refused()`, as a `serverLoad` can.
 */
export interface ClientLoadContext<
	Params = Readonly<Record<string, string>>,
	ServerData = object,
	Locals = object,
	Services = object,
> {
	/** The page's path parameters. */
	params: Params;
	/** The page's URL. */
	url: URL;
	/** Signal that is aborted when the page is not going to be shown. */
	signal: AbortSignal;
	/**
	 * The browser's `fetch`. A URL without an origin is resolved against
	 * the page's URL, and a request without a signal of its own is aborted
	 * with `signal`.
	 */
	fetch: PageFetch;
	/**
	 * The browser's services, by their names: what the factories of
	 * `clientServices` returned when the app started.
	 */
	services: Services;
	/**
	 * Values that the browser's before-load functions (`clientBeforeLoad`)
	 * returned: the level's own, and those of the layouts outside it.
	 */
	locals: Locals;
	/**
	 * Data that the level's `serverLoad` returned, when the data is already
	 * in the browser and no request is needed: for the page that the server
	 * rendered, for a shell that came with the page's data, and after a
	 * form, whose response has the page's data. `undefined` for a
	 * navigation and for a refetch.
	 *
	 * A load function that would load the same data as the server returns
	 * `served` when it is there: `served ?? fetchIt()`. For a level whose
	 * `serverLoad` returned nothing, or that has no `serverLoad`, `served`
	 * is an empty object.
	 */
	served: ServerData | undefined;
	/**
	 * Returns the data that the level's `serverLoad` returned, or an empty
	 * object for a level without a `serverLoad`. The browser sends one
	 * request to the server for all of a page's levels, and a load function
	 * that does not wait for `serverData()` runs in parallel with that
	 * request. For the page that the server rendered, the data comes from
	 * the document.
	 *
	 * When every level of the page that has something on the server has a
	 * `clientLoad`, the request is sent when the first of them calls
	 * `serverData()`, and not at all when none does. The page's hooks and
	 * before-load functions on the server do not run in that case.
	 *
	 * When the server responds with something other than data (a redirect,
	 * a level that refused), the promise rejects, the load function's
	 * return value is not used, and the signal is aborted.
	 */
	serverData(): Promise<ServerData>;
}

/**
 * Argument of a layout's `clientBeforeLoad`, the browser's before-load
 * function. The function runs in the browser whenever a page under the
 * layout is loaded, before the request to the server and before any load
 * function, and after the `clientBeforeLoad`s of the outer layouts. For
 * the page that the server rendered, it runs once the browser has
 * hydrated the page.
 *
 * The function's return value is in the `locals` of the layouts further
 * in, and of every `clientLoad` from its own level inward. It can return
 * `redirect()`, which sends no request to the server, and `refused()`,
 * which is a failure of its level.
 */
export interface ClientBeforeLoadContext<
	Params = Readonly<Record<string, string>>,
	Locals = object,
	Services = object,
> {
	/** The page's path parameters. */
	params: Params;
	/** The page's URL. */
	url: URL;
	/** Signal that is aborted when the page is not going to be shown. */
	signal: AbortSignal;
	/**
	 * The browser's `fetch`. A URL without an origin is resolved against
	 * the page's URL, and a request without a signal of its own is aborted
	 * with `signal`.
	 */
	fetch: PageFetch;
	/**
	 * The browser's services, by their names: what the factories of
	 * `clientServices` returned when the app started.
	 */
	services: Services;
	/** Values that the `clientBeforeLoad`s of the outer layouts returned. */
	locals: Locals;
}

/** A page in the browser's generated routes. */
export interface ClientRoute {
	/**
	 * The pattern of the page's route, in Bartok's notation
	 * (`/links/{slug}`). The renderer's `usePattern()` returns it on the
	 * page. The generated routes have it for every page. Without it, the
	 * hook returns an empty string.
	 */
	readonly pattern?: string;
	/**
	 * Functions that import the modules of the page's layouts, the
	 * outermost first. Each resolves to a `LevelModule`, but the type does
	 * not declare that. A module can have none of the exports that the
	 * client reads (a layout with only hooks and a before-load function has
	 * nothing for the browser), and TypeScript would reject it as a
	 * `LevelModule`.
	 */
	readonly layouts: readonly (() => Promise<object>)[];
	/** Function that imports the page's module. */
	readonly page: () => Promise<object>;
	/**
	 * Whether the browser must send a request to the server before the
	 * page is shown, because a level has hooks, a before-load function, or
	 * a load function. `"asked"` when every such level also has a
	 * `clientLoad`. The request is then sent when one of them calls
	 * `serverData()`, and not at all when none does. `"waits"` when a layout
	 * has a `clientBeforeLoad` or a `beforeLoad`. The request is then sent
	 * after those have let the page continue.
	 */
	readonly data: boolean | "asked" | "waits";
}

/** Finds the page for a path: its index in the routes, and its parameters. */
export type Find = {
	(method: string, path: string): Found;
	/**
	 * Finds the page for a path as if the pages in `declined` did not exist:
	 * the next page that matches the path, after a load function or a
	 * before-load function returned `NO_MATCH` in the browser. Without it,
	 * the client matches the pages' patterns with Bartok's route matcher,
	 * which it imports when the first page declines.
	 */
	next?: (path: string, declined: ReadonlySet<number>) => Found;
};

/** What a `Find` returns. */
export type Found =
	| { found: true; data: number; params: Readonly<Record<string, string>> }
	| { found: false };

const NOT_FOUND = Object.freeze({
	found: false,
	status: 404,
	allow: undefined,
});
const BAD_PARAMETER = Object.freeze({
	found: false,
	status: 400,
	allow: undefined,
});

/**
 * Creates the generated routes' matcher from the code that Bartok's route
 * compiler generated for the pages' patterns. The server matches with the
 * same code, so the browser finds the page that the server would. A slash at
 * the end of the path is ignored, for a catch-all page too, whose parameter
 * does not have it on either side.
 *
 * The code is part of the generated routes, so no code is generated from a
 * string at run time.
 */
export function matcher(
	make: (
		notFound: object,
		badParameter: object,
		decode: (value: string) => string | undefined,
		allow: (known: string[] | undefined, methods: string[]) => string[],
		constants: readonly unknown[],
	) => unknown,
	constants: readonly unknown[],
): Find {
	const find = make(NOT_FOUND, BAD_PARAMETER, decode, allow, constants) as Find;

	return (method, path) => {
		const bare = withoutTrailingSlash(path);
		const found = find(method, bare || "/");
		// The home page has no parameters, so what has one at `/` is a
		// catch-all at the root, whose parameter is then the slash.
		if (bare === "" && found.found) {
			for (const name in found.params) {
				return { ...found, params: { [name]: "" } };
			}
		}

		return found;
	};
}

function decode(value: string): string | undefined {
	try {
		return decodeURIComponent(value);
	} catch {
		return undefined;
	}
}

// For a path that other methods have. The browser asks with one method, so
// this is only here because the generated code names it.
function allow(known: string[] | undefined, methods: string[]): string[] {
	return known === undefined ? methods : [...new Set([...known, ...methods])];
}

/**
 * A page that can be shown: its modules, and the payload that they are
 * rendered with.
 */
export interface Shown {
	/**
	 * The page's URL. After a redirect, the URL is the redirect's target,
	 * and not the requested URL.
	 */
	url: string;
	layouts: readonly LevelModule[];
	page: LevelModule;
	payload: PagePayload;
	/**
	 * Where the page was found, when a load function or a before-load
	 * function sent the lookup on in the browser, with `NO_MATCH` or
	 * `rewrite()`. The page's data is requested from there again.
	 */
	place?: Place;
}

/**
 * Where a page is looked for after a load function or a before-load
 * function of the browser returned `NO_MATCH` or `rewrite()`, as the
 * server's router goes on after a route did.
 */
export interface Place {
	/** The path that is matched: the URL's own, or a rewrite's target. */
	path: string;
	/** Pages that declined the path, by their indexes in the routes. */
	declined: readonly number[];
}

export interface ClientOptions {
	routes: readonly ClientRoute[];
	find: Find;
	/** The app's origin. A URL with another origin is not a page of the app. */
	origin: string;
	/**
	 * Loads a URL with a full page load, as a link does without a script.
	 * The client calls it whenever it cannot load the page itself.
	 */
	reload: (url: string) => void;
	/** Function that sends the requests. By default, the global `fetch`. */
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
	/**
	 * The browser's services, which every load function and before-load
	 * function has in its argument.
	 */
	services?: object | undefined;
	/**
	 * ID of the build that the document came from. The client uses only the
	 * data of that build. By default, it uses the data of any build.
	 */
	buildId?: string;
	/**
	 * With `"redirect"`, a page's URL that ends with a slash becomes the URL
	 * without the slash (`addressOf()`). By default, what the routes plugin
	 * was given.
	 */
	trailingSlash?: TrailingSlash;
	/** Returns the current time in milliseconds. By default, `Date.now`. */
	now?: () => number;
	/** Receives what a `clientLoad` threw. By default, `console.error`. */
	report?: (error: unknown) => void;
	/**
	 * Development only: returns the module that replaced an imported
	 * module, or the module itself. An import returns the module that was
	 * imported first, however many times it runs.
	 */
	latest?: (module: LevelModule) => LevelModule;
}

/**
 * Result for a URL that the client cannot load as a page, and that
 * requires a full page load.
 */
export interface Leave {
	leave: string;
	/**
	 * Status of the response when the server responded to the data request
	 * with something other than data, or 0 when no response arrived.
	 */
	status?: number;
	/** Set when the server redirected more times than the client follows. */
	circle?: boolean;
}

/** Result of a submitted form (see `Client.submit()`). */
export type Sent =
	/**
	 * The page after the form, with the form's result. `reload` is set when a
	 * server of another build accepted the form: the page then has the data of
	 * before the form, and needs a full page load.
	 */
	| { shown: Shown; reload?: true }
	/** URL that the server form redirected to. */
	| { redirect: string }
	/**
	 * Status of the response when nothing that the client can read came
	 * back, or 0 when no response arrived.
	 */
	| { failed: number };

/**
 * Result of a refetch: the page has the new data, or the page stays as it
 * was, with what came back in place of data. When something else is shown
 * in the page's place, because the page does not stay, `refetch()`
 * returns `undefined` instead.
 */
export type Refetched =
	| { ok: true }
	| {
			ok: false;
			/**
			 * Status of what came back: of a level that refused or failed, of
			 * a redirect, or of a response that is not page data. 0 when no
			 * response arrived, and 200 when a load function of the browser
			 * declined the page or rewrote.
			 */
			status: number;
			/** Data that a level refused with. */
			data?: unknown;
			/**
			 * URL that the server redirected to. The client does not navigate
			 * there. The caller does, when the page does not stay.
			 */
			redirect?: string;
	  };

export interface Client {
	/** Returns the page that is shown. */
	current(): Shown | undefined;
	/**
	 * Shows a page, and notifies the listeners.
	 *
	 * @param again Whether the page is the one that is shown, with new data.
	 */
	show(shown: Shown, again?: boolean): void;
	/**
	 * Calls `listener` whenever a page is shown: another page, or the same
	 * page with refetched data (`again`). Returns a function that removes
	 * the listener.
	 */
	subscribe(listener: (shown: Shown, again: boolean) => void): () => void;
	/**
	 * Adopts the page that the server rendered, from the document's
	 * payload: imports the page's modules, and shows the page with the
	 * server's data. The browser's load functions (`clientLoad`) run later,
	 * in `complete()`, once the renderer has hydrated the page, because the
	 * server rendered the page without them.
	 *
	 * @param rendered Whether the document has the rendered page. When it
	 * does not (a shell with the page's data), there is nothing to hydrate,
	 * so the browser's load functions run before the page is shown. One of
	 * them can redirect, and the result is then the page at the redirect's
	 * target, or a URL for a full page load.
	 */
	adopt(
		payload: PagePayload,
		url: string,
		rendered?: boolean,
	): Promise<Shown | Leave>;
	/**
	 * Runs the browser's load functions for the page that is shown, with
	 * the page's current data: for the page that the server rendered, whose
	 * data is the server's. The page is shown again with the data that they
	 * returned, unless the data is unchanged, or another page is shown by
	 * then.
	 *
	 * Returns the URL that a load function redirected to, without following
	 * it.
	 */
	complete(): Promise<{ redirect: string } | undefined>;
	/**
	 * Loads and shows the page of a document without a payload: a
	 * client-rendered page (the mode `client`), whose document is a shell.
	 * The page is found as a navigation to the document's URL finds it: by
	 * its path, with its data requested when it has any, and with redirects
	 * followed. So the page that is shown can be at a different URL than the
	 * document.
	 *
	 * Returns a URL for a full page load when the server redirected to
	 * something that is not a page of the app. Something that cannot be
	 * shown at the document's own URL is not loaded again, because the same
	 * shell would arrive. A failure outside every level is shown in its
	 * place, which is the renderer's plain boundary. The failure's status is
	 * the status of the server's response when that is 400 or above, 404
	 * when the browser has no page for the path, and 500 otherwise.
	 */
	begin(url: string): Promise<Shown | Leave>;
	/**
	 * Loads the page of a URL: its modules, and its data when the page
	 * needs the server. Does not show the page.
	 *
	 * Returns `undefined` when there is nothing to show: the signal was
	 * aborted, or the URL gets a full page load (`reload` was called),
	 * which happens for everything that `load()` cannot handle itself.
	 */
	load(url: string | URL, signal?: AbortSignal): Promise<Shown | undefined>;
	/**
	 * Works like `load()`, but returns what it cannot handle instead of
	 * handling it. Returns the page, a URL for a full page load, or
	 * `undefined` when the signal was aborted. Uses the data that
	 * `prefetch()` kept for the URL, once.
	 */
	prepare(
		url: string | URL,
		signal?: AbortSignal,
	): Promise<Shown | Leave | undefined>;
	/**
	 * Returns whether the URL is a page of the app, as far as the browser
	 * knows.
	 */
	has(url: string | URL): boolean;
	/**
	 * Returns the URL that a page has in the address bar: the given URL, or
	 * the one without the slash at the end of its path, when the app has
	 * `trailingSlash: "redirect"`. A URL that is not a page's is returned as
	 * it is.
	 */
	addressOf(url: URL): URL;
	/**
	 * Imports the modules of a URL's page before the page is requested.
	 * With `data`, also requests the page's data, and keeps it for the next
	 * `prepare()` of that URL, for ten seconds. The client keeps one URL's
	 * data, and prefetching another URL's data discards it. Never causes a
	 * full page load.
	 */
	prefetch(url: string | URL, data?: boolean): void;
	/**
	 * Submits a form to a server form, from the page that is shown, with a
	 * POST to the page's data URL. The response has the page's data after
	 * the form, along with the form's result, and the page is shown with
	 * it, unless another page is shown by then. A redirect is returned, and
	 * not followed.
	 *
	 * Never causes a full page load, and never retries, because a form that
	 * is sent twice may be processed twice.
	 *
	 * When a server of another build responds, the function ran all the
	 * same. Its redirect is returned as any other, and its result is shown on
	 * the page as it was, because the data of another build cannot be shown.
	 * For an accepted form, the caller is told to reload the page, unless the
	 * page stays or has no data from the server.
	 *
	 * @param stay Only data replaces the page's data. When a level refused
	 * or failed after the form, or another page responded, the page is
	 * shown as it was, with the form's result. A form that did not reach
	 * its server form counts as failed, with the status of the refusal.
	 */
	submit(id: string, body: FormData, stay?: boolean): Promise<Sent>;
	/**
	 * Requests the data of the page that is shown again, and shows the page
	 * with it. Only one request is in flight at a time. A call while a
	 * request is in flight returns that request's result.
	 *
	 * Something that arrives in place of data is shown as a navigation to
	 * the page would show it: a level that refused or failed, with its
	 * boundary, or another page that responded. A redirect is reported and
	 * not followed, and so is a response that does not come from the pages
	 * (or no response at all). In those cases, the page stays as it was,
	 * and there is no full page load.
	 *
	 * Returns `undefined` when something else is shown by the time that the
	 * refetch ends (another page, or what came in place of data), or when
	 * no page is shown.
	 *
	 * @param stay Only data replaces data. For anything else, the page
	 * stays as it is, and the result describes what came back. The result
	 * of a submitted form stays available.
	 */
	refetch(stay?: boolean): Promise<Refetched | undefined>;
}

// A server that redirects in a circle is the browser's to complain about.
const MAX_REDIRECTS = 10;

// The path of what `rewrite()` returned, and none for `NO_MATCH`.
const pathOf = (reroute: object) =>
	(reroute as { path: string | undefined }).path;

// How long data that was asked for early is good for: the time between
// pointing at a link and clicking it, generously.
const KEPT_FOR = 10_000;

export function createClient(options: ClientOptions): Client {
	const { routes, find, origin, reload } = options;
	const ask = options.fetch ?? ((url, init) => fetch(url, init));
	const services = options.services ?? {};
	const { buildId } = options;
	// Data of another build names other pages by the same numbers.
	const isOurs = (value: unknown): value is Payload =>
		isPayload(value) && (buildId === undefined || value.pages === buildId);
	const now = options.now ?? Date.now;
	const slash = options.trailingSlash ?? TRAILING_SLASH;

	let shown: Shown | undefined;
	// What was asked for early, with its data.
	let kept:
		| {
				href: string;
				until: number;
				result: Promise<Shown | Leave | undefined>;
		  }
		| undefined;
	const listeners = new Set<(shown: Shown, again: boolean) => void>();
	// The data that is being asked for again, and for which page.
	let asking:
		| { from: Shown; result: Promise<Refetched | undefined> }
		| undefined;

	const report = options.report ?? ((error: unknown) => console.error(error));

	// The before-loads and the loads of the browser (`clientBeforeLoad`,
	// `clientLoad`, and a `beforeLoad` and a `load` of both sides), for a
	// page of which a level has one. The before-loads run first, one after
	// the other from the outermost, and the loads after them, together.
	// Nothing here waits for the server: a load that asks for its level's
	// data does. Whoever started them says what the server answered
	// (`settle`), or that it was not this page's data (`drop`).
	function loading(
		levels: readonly LevelModule[],
		url: URL,
		params: Readonly<Record<string, string>>,
		signal: AbortSignal | undefined,
		// The server's answer, where it is here before the loads begin.
		here?: PagePayload,
		// Whether that answer is a document's, for which the server ran the
		// before-loads and the loads of both sides: they do not run again,
		// and their levels keep the data that came.
		document = false,
		// The page that is loaded, by its place in the routes: a query that
		// a load calls with its argument is for that page.
		route: string | number | undefined = here?.route,
	) {
		const both = (level: LevelModule) =>
			!document && typeof level.load === "function" ? level.load : undefined;
		const bothBefore = (level: LevelModule) =>
			!document && typeof level.beforeLoad === "function"
				? level.beforeLoad
				: undefined;
		if (
			signal?.aborted ||
			!levels.some(
				(level) =>
					typeof level.clientLoad === "function" ||
					typeof level.clientBeforeLoad === "function" ||
					both(level) ||
					bothBefore(level),
			)
		) {
			return undefined;
		}

		const own = new AbortController();
		let give!: (payload: PagePayload) => void;
		let refuse!: (reason: unknown) => void;
		const server = new Promise<PagePayload>((resolve, reject) => {
			give = resolve;
			refuse = reject;
		});
		// A load that did not ask is not told.
		server.catch(() => {});
		// Whether a load asks for the server's data: yes when the first
		// does, and no when all are done and none did.
		let need!: (asks: boolean) => void;
		const needs = new Promise<boolean>((resolve) => {
			need = resolve;
		});
		const drop = () => {
			own.abort();
			refuse(own.signal.reason);
			need(false);
		};
		signal?.addEventListener("abort", drop, { once: true });

		// The page that is loaded, for a query that is called with the
		// argument of a load or of a before-load of both sides.
		const loads: LoadedPage = {
			route: typeof route === "number" ? route : undefined,
			params,
			url: url.href,
		};

		// The `fetch` of the loads and of the before-loads. An address
		// without an origin is read against the page that is loaded, and
		// not against the one that the browser still shows, and a request
		// that has no signal of its own is called off with the loads.
		const send: PageFetch = (input, init) =>
			input instanceof Request
				? fetch(input, init)
				: fetch(
						new URL(input, url),
						init?.signal ? init : { ...init, signal: own.signal },
					);

		// The before-loads: what each level's loads have as `locals`, and
		// where one stopped the page, by sending the browser elsewhere or
		// by refusing its level. A layout has one of the browser or one of
		// both sides, and each kind has locals of its own: a `clientLoad`
		// is given the first, and a `load` the second, as on the server,
		// where the first never ran.
		const before = (async (): Promise<
			| { redirect: RedirectOutcome }
			| { reroute: string | undefined }
			| {
					locals: object[];
					shared: object[];
					failure?: NonNullable<PagePayload["failure"]>;
			  }
		> => {
			const locals: object[] = [];
			const shared: object[] = [];
			let so: object = {};
			let sharedSo: object = {};
			for (let index = 0; index < levels.length; index++) {
				const level = levels[index]!;
				const either = bothBefore(level);
				const run = either ?? level.clientBeforeLoad;
				if (typeof run === "function") {
					let value: unknown;
					try {
						value = await (run as (context: unknown) => unknown)(
							either
								? ({
										params,
										url: new URL(url),
										signal: own.signal,
										fetch: send,
										services,
										ctx: undefined,
										locals: sharedSo,
										[LOADS]: loads,
									} satisfies BeforeLoadContext & { [LOADS]: LoadedPage })
								: ({
										params,
										url: new URL(url),
										signal: own.signal,
										fetch: send,
										services,
										locals: so,
									} satisfies ClientBeforeLoadContext),
						);
					} catch (error) {
						// Nobody is told what it did after it was called off.
						if (!own.signal.aborted) report(error);
						return {
							locals,
							shared,
							failure: { level: index, status: 500, data: undefined },
						};
					}

					if (value instanceof RedirectOutcome) return { redirect: value };
					if (isReroute(value)) return { reroute: pathOf(value) };
					if (value instanceof RefusedOutcome) {
						return {
							locals,
							shared,
							failure: {
								level: index,
								status: value.status,
								data: value.data,
							},
						};
					}

					// A copy: what the levels outside were given stays theirs.
					if (value !== undefined && value !== null) {
						if (either) sharedSo = { ...sharedSo, ...value };
						else so = { ...so, ...value };
					}
				}

				locals.push(so);
				shared.push(sharedSo);
			}

			return { locals, shared };
		})();

		const results = levels.map((level, index) => {
			const either = both(level);
			const load = either ?? level.clientLoad;
			if (typeof load !== "function") return undefined;

			return before
				.then((began) => {
					// A level that is not going to be shown loads nothing.
					if (
						"redirect" in began ||
						"reroute" in began ||
						(began.failure && index >= began.failure.level)
					) {
						return undefined;
					}

					if (either) {
						return (either as (context: unknown) => unknown)({
							params,
							url: new URL(url),
							signal: own.signal,
							fetch: send,
							services,
							ctx: undefined,
							locals: began.shared[index]!,
							[LOADS]: loads,
						} satisfies LoadContext & { [LOADS]: LoadedPage });
					}

					return (load as (context: unknown) => unknown)({
						params,
						url: new URL(url),
						signal: own.signal,
						fetch: send,
						services,
						locals: began.locals[index]!,
						served: here && (here.data[index] ?? {}),
						serverData() {
							need(true);
							return server.then((payload) => payload.data[index] ?? {});
						},
						[LOADS]: loads,
					} satisfies ClientLoadContext & { [LOADS]: LoadedPage });
				})
				.then(
					(value) => ({ value }),
					(error: unknown) => ({ error }),
				);
		});
		void Promise.all(results).then(() => need(false));

		return {
			drop,
			needs,
			/**
			 * Whether the before-load functions let the page continue. Not
			 * when one of them redirected, declined the page, or rewrote, in
			 * which case no request is sent to the server for the page.
			 */
			passed: before.then(
				(began) => !("redirect" in began) && !("reroute" in began),
			),
			/**
			 * Returns the page's payload with the data that the load
			 * functions returned, or the same payload when the data is
			 * unchanged. Returns a redirect when a before-load function or a
			 * load function redirected, a reroute when one returned `NO_MATCH`
			 * (`undefined`) or `rewrite()` (the path), and `undefined` when the
			 * signal was aborted.
			 *
			 * A level that the server refused is shown as the server
			 * reported it, unless a before-load function in the browser
			 * refused a level further out.
			 */
			async settle(
				payload: PagePayload,
			): Promise<
				| PagePayload
				| { redirect: string; status: number }
				| { reroute: string | undefined }
				| undefined
			> {
				const began = await before;
				if (own.signal.aborted) return undefined;
				if ("redirect" in began) {
					signal?.removeEventListener("abort", drop);
					drop();
					return {
						redirect: began.redirect.to,
						status: began.redirect.status,
					};
				}

				if ("reroute" in began) {
					signal?.removeEventListener("abort", drop);
					drop();
					return { reroute: began.reroute };
				}

				if (
					payload.failure &&
					!(began.failure && began.failure.level < payload.failure.level)
				) {
					signal?.removeEventListener("abort", drop);
					drop();
					return payload;
				}

				give(payload);
				const data = [...payload.data];
				let { failure } = began;
				let changed = false;
				// What each level's load set of the common data.
				const sets: (object | undefined)[] = [];
				const until = failure ? failure.level : results.length;
				for (let index = 0; index < until; index++) {
					const result = await results[index];
					if (own.signal.aborted) return undefined;
					if (!result) continue;

					if ("error" in result) {
						report(result.error);
						failure = { level: index, status: 500, data: undefined };
						break;
					}

					const { value } = result;
					if (value instanceof RedirectOutcome) {
						signal?.removeEventListener("abort", drop);
						own.abort();
						return { redirect: value.to, status: value.status };
					}

					if (isReroute(value)) {
						signal?.removeEventListener("abort", drop);
						own.abort();
						return { reroute: pathOf(value) };
					}

					if (value instanceof RefusedOutcome) {
						failure = { level: index, status: value.status, data: value.data };
						break;
					}

					const props: unknown =
						value instanceof LoadedOutcome ? value.props : (value ?? {});
					if (props !== data[index]) {
						data[index] = props as object;
						changed = true;
					}

					if (value instanceof LoadedOutcome) {
						sets[index] = value.options.common;
					}
				}

				signal?.removeEventListener("abort", drop);
				// The common data, as the server merges it: from the outermost
				// level in, a level's `common` export and then what its load
				// set, on the server and then here. The payload has what the
				// exports and the server's loads came to, so a value that a
				// load set here is taken unless a level further in has one of
				// its own there.
				const count = failure ? failure.level : levels.length;
				let common = payload.common as Record<string, unknown>;
				for (let index = 0; index < count; index++) {
					const set = sets[index] as Record<string, unknown> | undefined;
					if (!set) continue;
					for (const key of Object.keys(set)) {
						if ((payload.setAt?.[key] ?? -1) > index) continue;
						let inner = false;
						for (let at = index + 1; at < count && !inner; at++) {
							const declared = levels[at]!.common;
							inner = declared !== undefined && Object.hasOwn(declared, key);
						}

						if (inner) continue;
						if (common === payload.common) common = { ...common };
						common[key] = set[key];
					}
				}

				if (failure) {
					// As the server says it: the levels outside have their
					// data, and the others have none.
					data.length = Math.min(data.length, failure.level);
					return { ...payload, data, common, failure };
				}

				return changed || common !== payload.common
					? { ...payload, data, common }
					: payload;
			},
		};
	}

	const dropped = (loads: Promise<ReturnType<typeof loading>>) =>
		void loads.then((started) => started?.drop());

	// The next page for a path, after pages declined it in the browser: by
	// the finder where it can skip pages, and otherwise by Bartok's route
	// matcher over the pages' patterns, which is imported when it is first
	// needed.
	let matching: Promise<NonNullable<Find["next"]>> | undefined;
	async function next(
		path: string,
		declined: readonly number[],
	): Promise<Found> {
		const left = new Set(declined);
		if (find.next) return find.next(path, left);
		matching ??= import("./next-match.ts").then(({ nextMatch }) =>
			nextMatch(routes.map((route) => route.pattern)),
		);
		try {
			return (await matching)(path, left);
		} catch {
			return { found: false };
		}
	}

	// Where a page's data is asked for: at the page's path, or where the
	// browser's own loads sent the lookup on, with the pages that declined
	// there, whose data routes decline in turn.
	const dataUrl = (url: URL, place: Place | undefined) =>
		dataPath(place?.path ?? url.pathname) +
		url.search +
		(place?.declined.length
			? `${url.search ? "&" : "?"}${DECLINED}=${place.declined.join(",")}`
			: "");

	// Where the lookup goes on after a load of the browser declined a page
	// or rewrote, as the server's router goes on: at the new path, or at the
	// same one without the page that declined.
	function onward(
		url: URL,
		place: Place | undefined,
		payload: PagePayload,
		to: string | undefined,
		// The page that the browser found first, where another answered.
		first?: number,
	): Place {
		if (to !== undefined) {
			return { path: new URL(to, url).pathname, declined: [] };
		}

		const before = place?.path ?? url.pathname;
		// The path that the page answered at: the server may have rewritten.
		const path =
			payload.rendered === undefined
				? before
				: new URL(renderedUrlOf(payload, url)).pathname;
		const declined = new Set(path === before ? place?.declined : undefined);
		// A page that the server declined before this one answered.
		if (path === before && first !== undefined) declined.add(first);
		if (typeof payload.route === "number") declined.add(payload.route);
		return { path, declined: [...declined] };
	}

	// The payload of a page that was found where the browser's own loads
	// sent the lookup: with the URL that the page is rendered for, as after
	// a rewrite of the server.
	const placed = (
		payload: PagePayload,
		url: URL,
		place: Place | undefined,
	): PagePayload =>
		place && payload.rendered === undefined && place.path !== url.pathname
			? { ...payload, rendered: place.path + url.search }
			: payload;

	// What is shown where nothing can be: a failure outside every level,
	// which is the renderer's plain boundary.
	const nowhere = (url: URL, status: number): Shown => ({
		url: url.href,
		layouts: [],
		page: {},
		payload: {
			pages: buildId ?? "",
			route: -1,
			params: {},
			data: [],
			common: {},
			failure: { level: -1, status, data: undefined },
		},
	});

	const { latest } = options;
	const modulesOf = (route: ClientRoute) =>
		Promise.all([
			Promise.all(route.layouts.map((layout) => layout())),
			route.page(),
		]).then(
			latest
				? ([layouts, page]): [LevelModule[], LevelModule] => [
						layouts.map(latest),
						latest(page),
					]
				: undefined,
		);

	// The answer of the data route, with its status. For anything else that
	// came in its place (a page of HTML, the answer of a hook or of a host,
	// the data of another build) the status alone, and 0 for nothing at all.
	async function request(
		url: URL,
		signal: AbortSignal | undefined,
		place?: Place,
	): Promise<{ status: number; payload?: Payload }> {
		let status = 0;
		try {
			const response = await ask(dataUrl(url, place), {
				headers: { accept: "application/json" },
				signal,
			});
			// The status does not say what the answer is: a host of files
			// says 200 for everything that it has, and a failure has its
			// status in the body.
			status = response.status;
			const value: unknown = parse(await response.text(), MARKUP_REVIVERS);
			return isOurs(value) ? { status, payload: value } : { status };
		} catch {
			return { status };
		}
	}

	// As the server redirects it.
	function addressOf(url: URL): URL {
		const { pathname } = url;
		if (
			slash !== "redirect" ||
			url.origin !== origin ||
			!pathname.endsWith("/") ||
			pathname === "/"
		) {
			return url;
		}

		const path = withoutTrailingSlash(pathname) || "/";
		// The server leaves such a path alone: in a `Location` it is a host.
		if (path.startsWith("//")) return url;

		const found = find("GET", path);
		if (!found.found || !routes[found.data]) return url;

		const address = new URL(url);
		address.pathname = path;
		return address;
	}

	const resolve = (to: string | URL) =>
		addressOf(new URL(to, shown?.url ?? origin));

	const routeOf = (url: URL) => {
		if (url.origin !== origin) return undefined;
		const found = find("GET", url.pathname);
		return found.found ? routes[found.data] : undefined;
	};

	async function prepare(
		to: string | URL,
		signal?: AbortSignal,
	): Promise<Shown | Leave | undefined> {
		const url = resolve(to);

		if (kept?.href === url.href) {
			const early = kept;
			kept = undefined;
			if (early.until > now()) {
				const result = await early.result;
				if (signal?.aborted) return undefined;
				// Anything but a page is asked for again: the answer may be
				// another by now, and it is this request that decides.
				if (result && !("leave" in result)) return result;
			}
		}

		return fresh(url, signal);
	}

	async function fresh(
		from: URL,
		signal: AbortSignal | undefined,
		// Where a load of the browser sent the lookup on, for a page that is
		// loaded from there.
		start?: Place,
	): Promise<Shown | Leave | undefined> {
		let url = from;
		let place = start;
		const leave = (): Leave => ({ leave: url.href });
		// For what cannot be shown. A document would not help where the
		// browser's own loads sent the lookup on: the server knows nothing of
		// that, and its document would end up here again.
		const out = (status?: number): Shown | Leave =>
			place
				? nowhere(
						url,
						// No answer at all is no missing page.
						status === 0
							? 500
							: status !== undefined && status >= 400
								? status
								: 404,
					)
				: status === undefined
					? leave()
					: { ...leave(), status };

		for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
			if (url.origin !== origin) return leave();
			// Where a redirect led to as well.
			url = addressOf(url);

			const path = place?.path ?? url.pathname;
			let found: Found;
			if (place?.declined.length) {
				found = await next(path, place.declined);
				if (signal?.aborted) return undefined;
			} else {
				found = find("GET", path);
			}

			const route = found.found ? routes[found.data] : undefined;
			// No page has the path: the server may have something else there.
			if (!found.found || !route) return out();

			// At once, while the data is on its way. If the server answers
			// with another page, these were for nothing.
			let modules = modulesOf(route);
			modules.catch(() => {});
			// The loads of the browser begin when the modules are here, and
			// do not wait for the server.
			const at = url;
			let loads = modules.then(
				([layouts, page]) =>
					loading(
						[...layouts, page],
						at,
						found.params,
						signal,
						undefined,
						false,
						found.data,
					),
				() => undefined,
			);

			let payload: PagePayload | undefined;
			// The page that the browser found, where the server answered with
			// another at the same path.
			let first: number | undefined;
			let asks = route.data === true;
			if (route.data === "asked" || route.data === "waits") {
				// The loads of the browser say whether the server is asked,
				// or its before-loads when. Without them (a module that is
				// not what the routes were written for) it is, at once.
				const started = await loads;
				asks = started
					? await (route.data === "asked" ? started.needs : started.passed)
					: true;
				if (signal?.aborted) return undefined;
			}

			if (asks) {
				const { status, payload: got } = await request(url, signal, place);
				if (signal?.aborted) return undefined;
				if (!got) {
					dropped(loads);
					return out(status);
				}

				if ("redirect" in got) {
					dropped(loads);
					url = new URL(got.redirect, url);
					place = undefined;
					continue;
				}

				payload = got;
				if (payload.route !== found.data) {
					// A level declined or rewrote, and another page answered.
					dropped(loads);
					const other =
						typeof payload.route === "number"
							? routes[payload.route]
							: undefined;
					// Not a page that declined here: a host of files has one
					// file for the path, whatever the request names.
					if (!other || place?.declined.includes(payload.route as number)) {
						return out();
					}

					first = found.data;
					modules = modulesOf(other);
					loads = modules.then(
						([layouts, page]) =>
							loading(
								[...layouts, page],
								at,
								got.params,
								signal,
								undefined,
								false,
								got.route,
							),
						() => undefined,
					);
				}
			}

			let layouts: LevelModule[];
			let page: LevelModule;
			try {
				[layouts, page] = await modules;
			} catch {
				// A file that is gone, as after a deploy: the server has the
				// new ones.
				return leave();
			}

			if (signal?.aborted) return undefined;

			payload ??= payloadWithoutData(buildId ?? "", found.data, found.params, [
				...layouts,
				page,
			]);

			const started = await loads;
			if (started) {
				const settled = await started.settle(payload);
				if (!settled) return undefined;
				if ("redirect" in settled) {
					url = new URL(settled.redirect, url);
					place = undefined;
					continue;
				}

				if ("reroute" in settled) {
					// The page declined or rewrote in the browser: the lookup
					// goes on, at the same address.
					place = onward(url, place, payload, settled.reroute, first);
					continue;
				}

				payload = settled;
			}

			return place
				? {
						url: url.href,
						layouts,
						page,
						payload: placed(payload, url, place),
						place,
					}
				: { url: url.href, layouts, page, payload };
		}

		if (place) {
			report(
				new Error(
					`The page at ${url.pathname} was rewritten or declined more than ${MAX_REDIRECTS} times in the browser, last at ${place.path}`,
				),
			);
			return nowhere(url, 500);
		}

		return { ...leave(), circle: true };
	}

	function show(next: Shown, again = false): void {
		shown = next;
		for (const listener of listeners) listener(next, again);
	}

	async function again(
		from: Shown,
		stay: boolean,
	): Promise<Refetched | undefined> {
		const url = new URL(from.url);
		const { place } = from;
		const found = find("GET", url.pathname);
		const levels = [...from.layouts, from.page];
		// A load of the browser declined the page or rewrote: whatever is
		// there in its place is shown, as a navigation would show it.
		const elsewhere = async (to: Place): Promise<Refetched | undefined> => {
			const result = await fresh(url, undefined, to);
			if (shown !== from || !result) return undefined;
			if ("leave" in result) {
				return {
					ok: false,
					status: result.status ?? 0,
					redirect: result.leave,
				};
			}

			show(result);
			return undefined;
		};
		// The loads of the browser are asked again as well, beside the
		// server.
		const started = loading(
			levels,
			url,
			from.payload.params,
			undefined,
			undefined,
			false,
			from.payload.route,
		);

		let payload: PagePayload;
		// Of the page that the browser finds at the URL, which the server is
		// asked for. Where the browser's own loads sent the lookup on, of the
		// page that is shown: they are not asked again.
		const { route } = from.payload;
		const needed = place
			? typeof route === "number" && (routes[route]?.data ?? false)
			: found.found
				? routes[found.data]?.data
				: false;
		if (
			started && needed === "asked"
				? await started.needs
				: started && needed === "waits"
					? await started.passed
					: needed
		) {
			const { status, payload: got } = await request(url, undefined, place);
			if (shown !== from) {
				started?.drop();
				return undefined;
			}

			if (!got) {
				started?.drop();
				return { ok: false, status };
			}

			if ("redirect" in got) {
				started?.drop();
				return {
					ok: false,
					status: got.status,
					redirect: new URL(got.redirect, from.url).href,
				};
			}

			if (got.route !== from.payload.route) {
				// A level declined or rewrote, and another page answered.
				started?.drop();
				if (stay) return { ok: false, status };

				const other =
					typeof got.route === "number" ? routes[got.route] : undefined;
				if (!other) return { ok: false, status };
				let layouts, page;
				try {
					[layouts, page] = await modulesOf(other);
				} catch {
					return { ok: false, status };
				}

				const settled = await loading(
					[...layouts, page],
					url,
					got.params,
					undefined,
					undefined,
					false,
					got.route,
				)?.settle(got);
				if (settled && "redirect" in settled) {
					return {
						ok: false,
						status: settled.status,
						redirect: new URL(settled.redirect, from.url).href,
					};
				}

				if (settled && "reroute" in settled) {
					return elsewhere(onward(url, place, got, settled.reroute));
				}

				if (shown !== from) return undefined;
				show({
					url: from.url,
					layouts,
					page,
					payload: placed(settled ?? got, url, place),
					...(place && { place }),
				});
				return undefined;
			}

			payload = placed(got, url, place);
		} else {
			// Nothing of the server, or nothing that a load of the browser
			// asks it for: what the page has is all that there is, but for
			// what its own loads give.
			if (!started) return { ok: true };
			if (shown !== from) {
				started.drop();
				return undefined;
			}

			payload = payloadWithoutData(
				buildId ?? "",
				from.payload.route,
				from.payload.params,
				levels,
			);
			// With the parameters, the URL that they are of.
			const { rendered } = from.payload;
			if (rendered !== undefined) payload.rendered = rendered;
		}

		if (started) {
			const settled = await started.settle(payload);
			if (shown !== from || !settled) return undefined;
			if ("redirect" in settled) {
				return {
					ok: false,
					status: settled.status,
					redirect: new URL(settled.redirect, from.url).href,
				};
			}

			if ("reroute" in settled) {
				if (stay) return { ok: false, status: 200 };
				return elsewhere(onward(url, place, payload, settled.reroute));
			}

			payload = settled;
		}

		const { failure } = payload;
		if (failure) {
			if (stay) {
				return { ok: false, status: failure.status, data: failure.data };
			}

			// As a navigation to the page shows it.
			show({ ...from, payload });
			return undefined;
		}

		const { form } = from.payload;
		show({ ...from, payload: form ? { ...payload, form } : payload }, true);
		return { ok: true };
	}

	async function adopt(
		payload: PagePayload,
		url: string,
		rendered = true,
	): Promise<Shown | Leave> {
		const route =
			typeof payload.route === "number" ? routes[payload.route] : undefined;
		if (!route) {
			throw new Error(
				`The server rendered the page for a route that the browser's routes do not have: ${String(payload.route)}`,
			);
		}

		// A host of files may have the document at the URL with a slash.
		url = addressOf(new URL(url)).href;
		const [layouts, page] = await modulesOf(route);
		let adopted: Shown = { url, layouts, page, payload };
		if (!rendered && !payload.failure) {
			const settled = await loading(
				[...layouts, page],
				new URL(url),
				payload.params,
				undefined,
				payload,
				true,
			)?.settle(payload);
			if (settled && "redirect" in settled) {
				const result = (await fresh(
					new URL(settled.redirect, url),
					undefined,
				))!;
				if (!("leave" in result)) show(result);
				return result;
			}

			if (settled && "reroute" in settled) {
				const at = new URL(url);
				const result = (await fresh(
					at,
					undefined,
					onward(at, undefined, payload, settled.reroute),
				))!;
				if (!("leave" in result)) show(result);
				return result;
			}

			if (settled) adopted = { ...adopted, payload: settled };
		}

		show(adopted);
		return adopted;
	}

	return {
		current: () => shown,
		show,
		prepare,
		has: (url) => routeOf(resolve(url)) !== undefined,
		addressOf,

		async load(to, signal) {
			const result = await prepare(to, signal);
			if (result && "leave" in result) {
				reload(result.leave);
				return undefined;
			}

			return result;
		},

		prefetch(to, data = false) {
			const url = resolve(to);
			const route = routeOf(url);
			if (!route) return;

			if (!data || !route.data) {
				modulesOf(route).catch(() => {});
				return;
			}

			// Already on its way, or just here.
			if (kept?.href === url.href && kept.until > now()) return;
			kept = {
				href: url.href,
				until: now() + KEPT_FOR,
				result: fresh(url, undefined),
			};
		},

		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		async submit(id, body, stay = false) {
			const from = shown;
			if (!from) return { failed: 0 };

			const url = new URL(from.url);
			url.searchParams.delete(ACTION);
			url.searchParams.set(ACTION, id);

			let status = 0;
			let got: Payload | undefined;
			let others = false;
			try {
				const response = await ask(dataUrl(url, from.place), {
					method: "POST",
					body,
					headers: { accept: "application/json" },
				});
				status = response.status;
				const value: unknown = parse(await response.text(), MARKUP_REVIVERS);
				if (isPayload(value)) got = value;
				others = !isOurs(value);
			} catch {
				// Nothing came, or nothing that can be read.
			}

			if (!got) return { failed: status };
			if ("redirect" in got) {
				return { redirect: new URL(got.redirect, from.url).href };
			}

			if (
				others ||
				(stay && (got.failure || got.route !== from.payload.route))
			) {
				// What came is not the page's data, or is of another build, whose
				// pages have other numbers: the page is as it was, but for what
				// became of the form.
				const { form } = got;
				if (!form) return { failed: got.failure?.status ?? status };

				const kept: Shown = { ...from, payload: { ...from.payload, form } };
				if (shown === from) show(kept, true);
				const { route } = from.payload;
				return others &&
					!stay &&
					form.ok &&
					!(typeof route === "number" && routes[route]?.data === false)
					? { shown: kept, reload: true }
					: { shown: kept };
			}

			let { layouts, page } = from;
			if (got.route !== from.payload.route) {
				// A level declined or rewrote, and another page answered.
				const other =
					typeof got.route === "number" ? routes[got.route] : undefined;
				if (!other) return { failed: status };
				try {
					[layouts, page] = await modulesOf(other);
				} catch {
					return { failed: status };
				}
			}

			let payload: PagePayload = got;
			if (!got.failure) {
				// The page as it is after the form is put together as any
				// page is: with what its own loads give.
				const settled = await loading(
					[...layouts, page],
					new URL(from.url),
					got.params,
					undefined,
					got,
				)?.settle(got);
				if (settled && "redirect" in settled) {
					return { redirect: new URL(settled.redirect, from.url).href };
				}

				if (settled && "reroute" in settled && !stay) {
					// A load of the browser declined the page or rewrote after
					// the form: what is there in its place is shown.
					const at = new URL(from.url);
					const result = await fresh(
						at,
						undefined,
						onward(at, from.place, got, settled.reroute),
					);
					if (!result || "leave" in result) return { failed: status };
					if (shown === from) show(result);
					return { shown: result };
				}

				// For a page that stays, as a level that failed.
				payload =
					settled && "reroute" in settled
						? { ...got, failure: { level: 0, status: 200, data: undefined } }
						: (settled ?? got);
				if (stay && payload.failure) {
					const { form } = got;
					if (!form) return { failed: payload.failure.status };

					const kept: Shown = {
						...from,
						payload: { ...from.payload, form },
					};
					if (shown === from) show(kept, true);
					return { shown: kept };
				}
			}

			const { place } = from;
			const next: Shown = {
				url: from.url,
				layouts,
				page,
				payload: placed(payload, new URL(from.url), place),
				...(place && { place }),
			};
			if (shown === from) show(next);
			return { shown: next };
		},

		refetch(stay = false) {
			const from = shown;
			if (!from) return Promise.resolve(undefined);
			// Whoever asked first said whether the page stays.
			if (asking?.from === from) return asking.result;

			const result = again(from, stay).finally(() => {
				if (asking?.result === result) asking = undefined;
			});
			asking = { from, result };
			return result;
		},

		async begin(url) {
			const from = addressOf(new URL(url));
			let result = (await fresh(from, undefined))!;
			if ("leave" in result) {
				// Another address, which the server may have something at.
				if (result.leave !== from.href && !result.circle) return result;

				const { status } = result;
				result = nowhere(
					from,
					status !== undefined && status >= 400
						? status
						: status === undefined && !routeOf(from)
							? 404
							: 500,
				);
			}

			show(result);
			return result;
		},

		adopt,

		async complete() {
			const from = shown;
			if (!from || from.payload.failure) return undefined;

			const settled = await loading(
				[...from.layouts, from.page],
				new URL(from.url),
				from.payload.params,
				undefined,
				from.payload,
				true,
			)?.settle(from.payload);
			if (!settled || shown !== from) return undefined;
			if ("redirect" in settled) {
				return { redirect: new URL(settled.redirect, from.url).href };
			}

			if ("reroute" in settled) {
				// After the server's page was taken over: the page that the
				// lookup goes on to is shown in its place.
				const at = new URL(from.url);
				const result = await fresh(
					at,
					undefined,
					onward(at, from.place, from.payload, settled.reroute),
				);
				if (!result || shown !== from) return undefined;
				if ("leave" in result) return { redirect: result.leave };
				show(result);
				return undefined;
			}

			if (settled !== from.payload) {
				// The same page with other data, or a level that refused, as
				// a navigation to the page shows it.
				show({ ...from, payload: settled }, !settled.failure);
			}

			return undefined;
		},
	};
}
