import {
	BartokResponse,
	chain,
	empty,
	ErrorResponse,
	html,
	meta,
	NO_MATCH,
	plugin,
	redirect,
	responseProtocol,
	rewrite,
	type BaseContext,
	type NoMatch,
	type PathParams,
	type Rewrite,
} from "bartokjs";
import {
	addresses,
	localizedRoutes,
	type Address,
	type Addresses,
	type LocalizedRoutesOptions,
} from "bartokjs/localized-routes";
import { selfFetch } from "bartokjs/fetch";
import { trailingSlash, trailingSlashPolicy } from "bartokjs/trailing-slash";
import { stringify } from "devalue";
import { renderAssets, type Assets, type RenderedAssets } from "./assets.ts";
import { renderDocument } from "./document.ts";
import { mergeHead, renderHead, type HeadOf } from "./head.ts";
import {
	isReroute,
	LoadedOutcome,
	RedirectOutcome,
	RefusedOutcome,
	type Answer,
	type LoadedOptions,
} from "./outcome.ts";
import {
	BUILD_ID,
	DATA_PREFIX,
	DATA_SUFFIX,
	dataPath,
	DECLINED,
	pagePathOf,
	renderedUrlOf,
	TRAILING_SLASH,
	withoutTrailingSlash,
	type Failure,
	type NamedFailure,
	type PagePayload,
	type RedirectPayload,
	type TrailingSlash,
} from "./payload.ts";
import {
	CALL_PREFIX,
	callPath,
	QUERY_SUFFIX,
	type CallResult,
} from "./call.ts";
import type { BeforeLoadContext, LoadContext, PageFetch } from "./client.ts";
import { paramsOfCall } from "./server-call-params.ts";
import { ACTION, stillForms, withoutAction, type FormResult } from "./form.ts";
import { documentMarkups, WHOLE_MARKUP } from "./markup.ts";
import { stillNavigation } from "./navigation.ts";
import { headOf, plan, type BoundaryHead, type BoundaryProps } from "./plan.ts";
import type {
	ServerRender,
	ServerRenderHooks,
	ServerServicesFactory,
} from "./plugin.ts";
import { stillRefetch } from "./refetch.ts";
import { RefusalResponse } from "./refusal.ts";
import type { RenderOptions, ServerRenderer } from "./renderer.ts";
import {
	actionOfRequest,
	levelOf,
	readForm,
	submit,
	type FormTable,
} from "./server-form.ts";
import { called, threw as callThrew } from "./server-call.ts";
import { thrownOf } from "./thrown.ts";

export {
	dataPath,
	pagePathOf,
	type BoundaryHead,
	type BoundaryProps,
	type FormTable,
};

/**
 * A layout's module. Every export is optional.
 *
 * `Component` is the type of a component for the page's renderer.
 */
export interface LayoutModule<Component = unknown> {
	/** The component. Without a component, the level only provides data. */
	readonly default?: Component;
	/**
	 * Component that is shown in place of a failed level: this level, or a
	 * level inside it.
	 */
	readonly Boundary?: Component;
	/** The level's declaration for the document's head. */
	readonly head?: HeadOf<any, any>;
	/** The level's head declaration while its `Boundary` is shown. */
	readonly boundaryHead?: BoundaryHead;
	/**
	 * Values that the level reads from the common data of the levels
	 * further in, with defaults for the values that no level sets.
	 */
	readonly common?: object;
	/** Chain of hooks for the pages under the layout. */
	readonly serverHooks?: unknown;
	/** Options for rendering the pages under the layout (`RenderOptionsOf`). */
	readonly renderOptions?: RenderOptionsOf;
	/**
	 * Before-load function, which runs before the load functions, and after
	 * the before-load functions of the outer levels.
	 */
	readonly serverBeforeLoad?: (context: any) => unknown;
	/**
	 * Load function that returns the level's data
	 * (`ServerLoadContext`). The load functions of a page's levels run
	 * concurrently.
	 */
	readonly serverLoad?: (context: any) => unknown;
	/**
	 * Load function that runs on either side (`LoadContext`): here for a
	 * document, and in the browser for a navigation. It does not run for a
	 * request of the page's data. A level has it alone, without a
	 * `serverLoad` or a `clientLoad`.
	 */
	readonly load?: (context: any) => unknown;
	/**
	 * The browser's load function, which returns the level's data in the
	 * browser, in place of the server's data (`ClientLoadContext`). The
	 * server does not use it, and renders with the data that `serverLoad`
	 * returned.
	 */
	readonly clientLoad?: (context: any) => unknown;
	/**
	 * Before-load function that runs on either side (`BeforeLoadContext`):
	 * here for a document, after the hooks and the `serverBeforeLoad`s of
	 * all the page's levels, and in the browser for a navigation. It does
	 * not run for a request of the page's data. A layout has it alone,
	 * without a `serverBeforeLoad` or a `clientBeforeLoad`.
	 */
	readonly beforeLoad?: (context: any) => unknown;
	/**
	 * The browser's before-load function, which runs in the browser before
	 * the request to the server and before the load functions
	 * (`ClientBeforeLoadContext`). The server does not use it.
	 */
	readonly clientBeforeLoad?: (context: any) => unknown;
}

/** A page's module. Its default export is the page's component. */
export interface PageModule<Component = unknown> {
	readonly default: Component;
	readonly Boundary?: Component;
	readonly head?: HeadOf<any, any>;
	readonly boundaryHead?: BoundaryHead;
	/** Fixed values for the common data, for a page without a load function. */
	readonly common?: object;
	readonly serverHooks?: unknown;
	readonly renderOptions?: RenderOptionsOf;
	readonly serverLoad?: (context: any) => unknown;
	readonly load?: (context: any) => unknown;
	readonly clientLoad?: (context: any) => unknown;
}

/**
 * The `renderOptions` that a page or a layout exports: the options for
 * rendering the page, or a function that returns them from the request's
 * context, possibly as a promise (for example, to send a crawler the whole
 * page). Server-only, and only called when a document is rendered.
 *
 * The levels' options are merged into one object, key by key, with an
 * inner level overriding an outer one, and the page's renderer receives
 * the result. So the options can include options that a renderer reads
 * and that the pages do not use.
 */
export type RenderOptionsOf<
	Ctx = any,
	Options extends RenderOptions = RenderOptions,
> = Options | ((ctx: Ctx) => Options | Promise<Options>);

export interface PageOptions<Component = unknown> {
	/** The pattern of the page's route, in Bartok's notation. */
	pattern: string;
	/**
	 * The page's renderer: a UI library on the server. Each page has its
	 * own renderer, so the pages of an app can have different renderers, as
	 * long as the pages of a layout share one.
	 */
	renderer: ServerRenderer<Component>;
	/**
	 * The page's ID in the payload (`route`), by which the browser
	 * identifies the page that was rendered. By default, the pattern.
	 */
	id?: string | number;
	/** The modules of the page's layouts, the outermost first. */
	layouts?: readonly LayoutModule<NoInfer<Component>>[];
	/**
	 * The page's module, or a function that imports it. A page with
	 * `serverHooks` must be given as a module, because the hooks must exist
	 * when the route is created.
	 */
	page:
		| PageModule<NoInfer<Component>>
		| (() => Promise<PageModule<NoInfer<Component>>>);
	/**
	 * The hooks and the before-load functions of the levels, in the levels'
	 * order. `serverHooks` are used as they are, and a before-load function
	 * is a hook that keeps what the function returned for the load
	 * functions (see `serverBefore()`).
	 */
	chain?: unknown;
	/**
	 * Functions that import the assets that each level needs in the
	 * document, and those of the browser entry:
	 * `() => import("./layout.tsx?assets")`. Without any, the page's
	 * document has the rendered HTML and the data, with no script and no
	 * style.
	 */
	assets?: readonly (() => Promise<{ readonly default: Assets }>)[];
	/**
	 * Whether the page has a data route. A page with nothing on the server
	 * (no hooks, no before-load function, and no load function at any
	 * level) does not need one.
	 */
	data?: boolean;
	/**
	 * Server forms that the page's forms can be submitted to (`forms()`).
	 * With them, the page has two more routes for a POST. The page's own
	 * path is for a form that is submitted without a script, and the
	 * response is the page. The page's data path is for a form that a
	 * script submits. A `client` page only has the second route, because it
	 * has no form before its script runs.
	 *
	 * A server form runs where the table declares: before a level of the
	 * page (after the hooks and the before-load functions of the levels
	 * outside that level), or after those of every level.
	 */
	forms?: FormTable;
	/**
	 * The page's rendering mode. By default, `"hydrate"`: the server
	 * renders the page, and the browser hydrates it. With `"client"`, the
	 * browser renders the page, and its document is a shell, with an empty
	 * root element and what the page's levels need (styles, modules, the
	 * browser entry). For such a page, the renderer is not called, and
	 * neither are its levels' components, so the server's modules do not
	 * need to have them. Whether a level has a `Boundary` is still read,
	 * for the head of a page that failed. Any value other than `undefined`
	 * means that the level has one.
	 */
	mode?: "hydrate" | "client";
	/**
	 * Whether the document of a `client` page has the page's data and head,
	 * in addition to the shell.
	 *
	 * By default, nothing of the page runs for its document, which is the
	 * same for every visitor: no hook of a level, no before-load function,
	 * and no load function. The document's head has what the levels declare
	 * without the page's data: a `head` that is an object, and not a `head`
	 * that is a function. The browser finds the page by its path, and
	 * requests the page's data when it has any. The page's guards run for
	 * that request.
	 *
	 * With `true`, the levels' hooks and load functions run for the
	 * document, as for any page. So the document has the page's status,
	 * headers, head, and data, and a redirect redirects the document.
	 */
	load?: boolean;
	/**
	 * What a request for the page's document gets when its path ends with a
	 * slash. By default, what the routes plugin was given.
	 */
	trailingSlash?: TrailingSlash;
	/**
	 * The plugins' functions for a document that the server renders
	 * (`serverRender`). Each is called once for a document, with the
	 * request's context, before the page is rendered. The component of the
	 * first one's `wrap` is the outermost.
	 */
	render?: readonly ServerRender<any, any, any>[];
	/**
	 * The factories of the request's services, the plugins' and then the
	 * app's. A later one's service replaces an earlier one's of the same
	 * name.
	 */
	services?: readonly ServerServicesFactory[] | undefined;
}

type Mode = "page" | "data";

// Where the run of a request has got to. A chain is shared by the pages
// under a layout, so what it finds out is kept by the request, for the
// page's own hooks to read.
interface Run {
	// Which of the page's two routes the request came to, or `"call"` for
	// one that came to a function of the server.
	mode: Mode | "call";
	// The level whose hooks or before-load are running, or `HANDLER` once
	// the page answers for itself.
	level: number;
	// The context as the last one to mark was given it.
	ctx: any;
	// For a form that was sent: the server forms of the page, and the level
	// before which the one that the request names runs, until it has run.
	forms?: FormTable;
	due?: number;
	// What became of the form, where the page goes on after it.
	form?: FormResult;
	// What the `serverBeforeLoad`s returned: after each level that has one,
	// what the load functions from that level inward have as `locals`, and
	// the last of them, which the next before-load has as its own.
	locals?: object;
	localsAt?: (object | undefined)[];
	// The factories of the request's services, of the page or of the
	// function of the server that the request came to.
	services?: readonly ServerServicesFactory[] | undefined;
}

const HANDLER = -1;
const runs = new WeakMap<object, Run>();

function mark(ctx: any, level: number): Run {
	let run = runs.get(ctx.request);
	if (run) {
		run.level = level;
		run.ctx = ctx;
	} else {
		// A chain that is used without `page()`: as a page's route.
		run = { mode: "page", level, ctx };
		runs.set(ctx.request, run);
	}

	return run;
}

// Runs the server form that the request names, where it is to run: before
// the level that is being entered, or after all of them.
//
// Gives nothing when the page goes on, which is then told what became of
// the form. Anything else is the answer: where the function redirected to,
// a response of its own, or an error by name for a form that could not be
// read, which is a failure of the level that was reached, as from a hook.
async function sendForm(run: Run, ctx: any): Promise<unknown> {
	run.due = undefined;
	const done = await submit(
		run.forms!,
		ctx,
		() => readForm(ctx),
		() => empty({ status: 404 }),
		(error) => ctx.request.reportError(error),
		// A form that the browser sent by itself has nothing of what was
		// typed left when the page comes again.
		run.mode === "page",
	);
	if ("form" in done) {
		run.form = done.form;
		return;
	}

	const { mode } = run;
	if ("redirect" in done) {
		// The page's own answer from here on: no level's.
		run.level = HANDLER;
		return redirected(mode, done.redirect);
	}

	const { answer: given } = done;
	if (given instanceof ErrorResponse) return given;

	run.level = HANDLER;
	return (
		(mode === "data" && given instanceof BartokResponse && redirectOf(given)) ||
		given
	);
}

// A rewrite is to the path of a page. Where it is the data of a page that
// was asked for, the data of that other page is what answers.
function rerouted(value: NoMatch | Rewrite, ctx: any): NoMatch | Rewrite {
	const { path } = value as unknown as { path: string | undefined };
	return path !== undefined && runs.get(ctx.request)?.mode === "data"
		? rewrite(dataPath(path))
		: value;
}

/**
 * Creates a hook (a `beforeHandler`) that marks the start of a level's
 * hooks. It goes before the `serverHooks` of every level except the
 * outermost, so that an error that one of them throws is attributed to
 * that level.
 *
 * A form that was submitted to a server form that is not behind that
 * level runs here, before the level's hooks. The hook then waits for the
 * form, and responds in the page's place when the function redirected.
 */
export function entering(level: number): (ctx: object) => void | Promise<void> {
	return (ctx) => {
		const run = mark(ctx, level);
		// A form whose server form is not behind this level runs before it.
		if (run.due !== undefined && run.due <= level) {
			return sendForm(run, ctx) as Promise<void>;
		}
	};
}

// What a before-load stopped with, on its way to the `onError` of the page.
class Stop {
	constructor(readonly outcome: RedirectOutcome | RefusedOutcome) {}
}

/**
 * Argument of a level's `serverLoad`, the server's load function: the
 * request's context, and what the level has of the page beside it. It has
 * the names that the arguments of a `load` and of a `clientLoad` have, so a
 * function reads `params`, `url`, and `locals` the same way on either
 * side.
 */
export interface ServerLoadContext<
	Params = Readonly<Record<string, string>>,
	Ctx = unknown,
	Locals = object,
	Services = object,
> {
	/**
	 * The request's context, as the hooks of the level and of the layouts
	 * outside it left it.
	 */
	ctx: Ctx;
	/** The page's path parameters. */
	params: Params;
	/**
	 * The URL that the browser requested the page at: the path before a
	 * rewrite, and without the name of a server form.
	 */
	url: URL;
	/**
	 * The request's signal (`ctx.request.abortSignal`), which is `undefined`
	 * on a platform that does not report disconnects.
	 */
	signal: AbortSignal | undefined;
	/**
	 * A `fetch` that sends a request to the app itself without the network
	 * (Bartok's `selfFetch()`), with the visitor's cookies, and a request
	 * to another origin over the network. A URL without an origin is
	 * resolved against `url`. The typed client accepts it as its `fetch`.
	 */
	fetch: PageFetch;
	/**
	 * The request's services, by their names: what the factories of
	 * `serverServices` returned. They are created when this is first read
	 * for the request.
	 */
	services: Services;
	/**
	 * Values that the `serverBeforeLoad`s returned: the level's own, and
	 * those of the layouts outside it.
	 */
	locals: Locals;
}

/**
 * Argument of a layout's `serverBeforeLoad`, the server's before-load
 * function. The function runs for every request that is behind the
 * layout, after the layout's hooks and the `serverBeforeLoad`s of the
 * outer layouts, and before any load function.
 *
 * The function's return value is in the `locals` of the layouts further
 * in, and of every `serverLoad` from its own level inward. It is not in
 * the request's context: a hook, a server form, a mutation, and a query
 * read the context, which a layout's `serverHooks` add to.
 */
export interface ServerBeforeLoadContext<
	Params = Readonly<Record<string, string>>,
	Ctx = unknown,
	Locals = object,
	Services = object,
> {
	/** The request's context, as the layout's hooks left it. */
	ctx: Ctx;
	/** The page's path parameters. */
	params: Params;
	/**
	 * The URL that the browser requested the page at: the path before a
	 * rewrite, and without the name of a server form. For a mutation or a
	 * query, it is the URL of the call.
	 */
	url: URL;
	/**
	 * The request's signal (`ctx.request.abortSignal`), which is `undefined`
	 * on a platform that does not report disconnects.
	 */
	signal: AbortSignal | undefined;
	/**
	 * A `fetch` that sends a request to the app itself without the network
	 * (Bartok's `selfFetch()`), with the visitor's cookies, and a request
	 * to another origin over the network. A URL without an origin is
	 * resolved against `url`. The typed client accepts it as its `fetch`.
	 */
	fetch: PageFetch;
	/**
	 * The request's services, by their names: what the factories of
	 * `serverServices` returned. They are created when this is first read
	 * for the request.
	 */
	services: Services;
	/** Values that the `serverBeforeLoad`s of the outer layouts returned. */
	locals: Locals;
}

const NO_LOCALS: object = Object.freeze({});

// What a load function or a before-load function of the server is given.
// The URL and the signal are made when they are read: a URL costs a request
// that reads none, and so does a signal.
function argument(ctx: any, href: () => string, locals: object) {
	let url: URL | undefined;
	let send: PageFetch | undefined;
	return {
		ctx,
		params: ctx.params,
		get url() {
			return (url ??= new URL(href()));
		},
		get signal() {
			return ctx.request.abortSignal as AbortSignal | undefined;
		},
		get fetch() {
			return (send ??= fetchOf(ctx, href));
		},
		get services() {
			return servicesOf(ctx);
		},
		locals,
	} satisfies ServerLoadContext;
}

// The services of a request: what the factories return, the plugins' and
// then the app's, made when the first of them is read and kept for the
// request, and not for a run of it, so that the page which answers after
// another declined has the same ones. A request that the app sent into
// itself is another request, with services of its own.
const made = new WeakMap<object, object>();

function servicesOf(ctx: any): object {
	const { request } = ctx;
	let services = made.get(request);
	if (!services) {
		services = {};
		for (const create of runs.get(request)?.services ?? []) {
			Object.assign(services, create(ctx));
		}
		made.set(request, services);
	}

	return services;
}

// The `fetch` of a load or a before-load on the server: the app's own, for
// the visitor. An address without an origin is read against the page's, as
// the browser's half reads it, and not against the request's, which is
// another one for the page's data.
function fetchOf(ctx: any, href: () => string): PageFetch {
	const own = selfFetch(ctx);
	return (input, init) =>
		own(input instanceof Request ? input : new URL(input, href()), init);
}

/**
 * Creates the hook (a `beforeHandler`) that runs a layout's
 * `serverBeforeLoad`: `.beforeHandler(serverBefore(level,
 * serverBeforeLoad))`. The function's return value is the `locals` of the
 * before-load functions further in and of the load functions from that
 * level inward. It is kept for the request, and not in the request's
 * context.
 *
 * A response that the function returns answers the request, as from any
 * hook.
 */
export function serverBefore(
	level: number,
	fn: (context: any) => unknown,
): (ctx: object) => Promise<void> {
	return async (ctx: any) => {
		const run = mark(ctx, level);
		if (run.due !== undefined && run.due <= level) {
			const answered = await sendForm(run, ctx);
			if (answered !== undefined) return answered as unknown as undefined;
		}

		const outside = run.locals ?? NO_LOCALS;
		const given = stopOrGiven(
			await fn(argument(ctx, () => addressOf(ctx), outside)),
		);
		if (isReroute(given)) return rerouted(given, ctx) as unknown as undefined;
		if (isAnswer(given)) return given as unknown as undefined;
		// A copy: what the levels outside were given stays theirs.
		run.locals = { ...outside, ...given };
		(run.localsAt ??= [])[level] = run.locals;
	};
}

// What Bartok takes for a response, from a hook or from a handler.
function isAnswer(value: unknown): value is Answer {
	return (
		responseProtocol.isTyped(value) || responseProtocol.isSerialized(value)
	);
}

function stopOrGiven(given: unknown): object {
	if (given instanceof RedirectOutcome || given instanceof RefusedOutcome) {
		throw new Stop(given);
	}

	return (given ?? {}) as object;
}

/**
 * Context that a level's chain starts with: the request's context, with
 * the parameters of the level's path.
 */
export type Within<Pattern extends string> = BaseContext & {
	params: PathParams<Pattern>;
};

/**
 * Context that a chain's handler receives, which is the `ctx` of a
 * level's load function or before-load function.
 */
export type CtxOf<C> = C extends {
	createHandler(handler: (ctx: infer Ctx) => any): any;
}
	? Ctx
	: never;

/**
 * Creates the routes of a page: one that renders the page, and one that
 * returns the data that the page is rendered with.
 *
 * A request for either route goes through the hooks and the before-load
 * functions of the page's levels, from the outside in. Then the load
 * functions of all levels run concurrently. The outermost level that does
 * not return data decides the response. `NO_MATCH` and a rewrite work as
 * they do in Bartok, a redirect redirects, and a refusal or a thrown error
 * puts a `Boundary` in place of that level, inside the outer layouts.
 *
 * The page's renderer receives the `renderOptions` of the levels that are
 * shown, with an inner level overriding an outer one.
 */
export function page<Component>(
	options: PageOptions<Component>,
): ReturnType<typeof plugin> {
	const { pattern } = options;

	// The `onError` is before the `afterHandler`, so the second is not asked
	// about what the first answers.
	const front = (
		mode: Mode,
		begin: (ctx: any) => unknown = (ctx) => {
			runs.set(ctx.request, {
				mode,
				level: 0,
				ctx,
				services: options.services,
			});
		},
	) =>
		chain()
			.onError((error, ctx) => failed(options, mode, error, ctx))
			.afterHandler((response, ctx) => returned(options, mode, response, ctx))
			.beforeHandler(
				mode === "data"
					? (ctx: any) =>
							declinedIn(ctx, options.id) ? NO_MATCH : (begin(ctx) as never)
					: (begin as (ctx: any) => any),
			);

	const handler = (mode: Mode) => (ctx: any) => {
		mark(ctx, HANDLER);
		return respond(options, mode, ctx, undefined);
	};

	// A form that was sent. Its server form runs behind the layouts above
	// its own module: before the first level of the page that is not one of
	// them (`entering()` and `serverBefore()` see to that), or here,
	// after everything that may refuse the page. The page then answers with
	// what the form left.
	const { forms } = options;
	const sent = (mode: Mode) =>
		front(mode, (ctx) => {
			const run: Run = {
				mode,
				level: 0,
				ctx,
				forms: forms!,
				due: levelOf(forms!, actionOfRequest(ctx)),
				services: options.services,
			};
			runs.set(ctx.request, run);
			// Behind no layout at all: before the outermost level's hooks.
			if (run.due === 0) return sendForm(run, ctx);
		});
	const submitted = (mode: Mode) => async (ctx: any) => {
		const run = runs.get(ctx.request)!;
		if (run.due !== undefined) {
			const answered = await sendForm(run, ctx);
			if (answered !== undefined) return answered;
		}

		mark(ctx, HANDLER);
		return respond(options, mode, ctx, undefined, undefined, run.form);
	};

	// The routes are not in the type: nothing asks them through a typed
	// client yet.
	let routes: any = plugin();
	const between = options.chain === undefined ? [] : [options.chain];
	const client = options.mode === "client";
	// Before anything of the page: a redirect needs none of it. Without the
	// option the app may have the plugin itself, whose policy stays.
	const slash = options.trailingSlash ?? TRAILING_SLASH;
	const before: unknown[] =
		slash === undefined
			? []
			: // The second for a catch-all, which the plugin leaves alone.
				[trailingSlash(slash), meta(trailingSlashPolicy, slash)];
	// A page is the same with a slash at the end and without. A catch-all has
	// the slash in its parameter, and its data is asked for without.
	const catchAll = CATCH_ALL.exec(pattern)?.[1];
	if (catchAll !== undefined) before.push(withoutSlashIn(catchAll));
	routes =
		client && !options.load
			? routes.get(pattern, ...before, (ctx: any) => shell(options, ctx))
			: routes.get(
					pattern,
					...before,
					front("page"),
					...between,
					handler("page"),
				);
	if (forms && !client) {
		// The form is read when its server form is to run: one that is
		// refused before that is not read.
		routes = routes.post(
			pattern,
			...before,
			sent("page"),
			...between,
			submitted("page"),
		);
	}

	// A page without data of the server has its forms sent to where its
	// data would be all the same.
	if (options.data === false && !forms) return routes;

	// A pattern that ends in a `{+rest}` goes on after it as any other does:
	// the parameter is what is between.
	const dataPattern =
		pattern === "/"
			? DATA_PREFIX + DATA_SUFFIX
			: DATA_PREFIX + pattern + DATA_SUFFIX;

	if (options.data !== false) {
		routes = routes.get(
			dataPattern,
			front("data"),
			...between,
			handler("data"),
		);
	}

	if (forms) {
		routes = routes.post(
			dataPattern,
			sent("data"),
			...between,
			submitted("data"),
		);
	}

	return routes;
}

const CATCH_ALL = /\{\+([^}]+)\}$/;

function withoutSlashIn(name: string) {
	return chain<BaseContext & { params: Record<string, string> }>().derive(
		"params",
		({ params }) => ({
			...params,
			[name]: withoutTrailingSlash(params[name]!),
		}),
	);
}

/**
 * Creates the routes for the paths under `/_app/data` and `/_app/fn` that no
 * page and no server function has. They respond with a 404 for every method.
 * A catch-all page would match these paths otherwise, and respond with its
 * document where the browser or a build expects data.
 */
export function reserved(): ReturnType<typeof plugin> {
	const missing = () => empty({ status: 404 });
	// The routes are not in the type, as a page's are not.
	const routes: any = plugin();
	return routes
		.all(DATA_PREFIX + "{+rest}", missing)
		.all(CALL_PREFIX + "{+rest}", missing);
}

/**
 * Creates the chain that gives the pages after it their localized
 * addresses: `localizedRoutes()` of `bartokjs/localized-routes`, for the
 * pages' routes and for the routes of their data. A page at `/es/acerca-de`
 * has its data at `/_app/data/es/acerca-de/data.json`, where the browser asks
 * for it and where a build writes it. The generated `pages` begins with it
 * when the routes plugin is given `addresses`.
 *
 * With `options`, which are those of `localizedRoutes()`, `use` is called
 * for a page's data too, with the page's address and the route of the data:
 * a page and its data are behind the same chain. The plugin's `localized`
 * option names the module that exports them.
 *
 * @param site The app's addresses, from `addresses()`.
 * @param options The options of `localizedRoutes()`.
 */
export function localizedPages<
	Requires extends object = BaseContext,
	LanguageRequires extends object = BaseContext,
>(
	site: Addresses<any>,
	options: LocalizedRoutesOptions<Requires, LanguageRequires> = {},
): ReturnType<typeof localizedRoutes<Requires, LanguageRequires>> {
	// The page's address of each address of its data.
	const pageOf = new WeakMap<Address, Address>();
	const { use } = options;

	return localizedRoutes(
		addresses((pattern) => {
			if (!pattern.startsWith(DATA_PREFIX) || !pattern.endsWith(DATA_SUFFIX)) {
				return site.of(pattern);
			}

			// The data of a page, at each of the page's addresses.
			const page =
				pattern.slice(DATA_PREFIX.length, -DATA_SUFFIX.length) || "/";
			// An address that redirects to a language is for a document
			// alone. One where the page itself answers has its data too.
			return site
				.of(page)
				.filter((address) => address.negotiated !== true)
				.map((address) => {
					const data = { ...address, pattern: dataPath(address.pattern) };
					pageOf.set(data, address);
					return data;
				});
		}),
		{
			...options,
			...(use && {
				use: (address, route) => use(pageOf.get(address) ?? address, route),
			}),
		},
	);
}

/**
 * Options of `mutations()` and `queries()`: the mutations or the queries
 * behind the same layouts.
 */
export interface CallsOptions {
	/**
	 * Pattern of the path that the pages under those layouts share. A call
	 * sends the parameters that the pattern has, and the layouts' hooks and
	 * the functions have them as `ctx.params`. The functions' URLs do not
	 * have the path.
	 */
	prefix: string;
	/** Chain of the hooks and the before-load functions of those layouts. */
	chain?: unknown;
	/** Functions that import each server function's module, by its name. */
	load: Readonly<Record<string, () => Promise<unknown>>>;
	/**
	 * The factories of the request's services, for the before-load
	 * functions of those layouts.
	 */
	services?: readonly ServerServicesFactory[] | undefined;
}

/**
 * Creates the routes of mutations (`serverMutation()`): one route for each
 * mutation, which the browser posts to when the mutation is called.
 *
 * A request goes through the hooks and the before-load functions of the
 * layouts above the mutation's module, as a request for one of their
 * pages does. A hook or a before-load function that stops the request
 * stops the call. The response's body reports a refusal or a redirect to
 * the browser, which rejects the call.
 */
export function mutations(options: CallsOptions): ReturnType<typeof plugin> {
	return callRoutes(options, "mutation");
}

/**
 * Creates the routes of queries (`serverQuery()`), behind their layouts
 * like the routes of mutations. A query has two routes, at one path that
 * ends with a key of the query's argument, which the server does not read.
 * One route is for a GET, with the argument in the query string. The
 * other is for a POST, for an argument that would make the URL too long.
 */
export function queries(options: CallsOptions): ReturnType<typeof plugin> {
	return callRoutes(options, "query");
}

function callRoutes(
	options: CallsOptions,
	kind: "mutation" | "query",
): ReturnType<typeof plugin> {
	const between = options.chain === undefined ? [] : [options.chain];
	// The `onError` is before the `afterHandler`, as for a page.
	const front = () =>
		chain()
			.onError((error, ctx) => callFailed(error, ctx))
			.afterHandler((response, ctx) => callReturned(response, ctx))
			.beforeHandler(((ctx: any) => {
				runs.set(ctx.request, {
					mode: "call",
					level: 0,
					ctx,
					services: options.services,
				});
			}) as (ctx: any) => any);

	// In the place of the parameters of the function's own path, before
	// anything of the levels runs.
	const params = chain().derive(
		"params",
		({ request }: BaseContext) =>
			paramsOfCall(options.prefix, request.queryString) ??
			callAnswer({ ok: false, status: 400 }),
	);

	let routes: any = plugin();
	for (const [id, load] of Object.entries(options.load)) {
		const handler = async (ctx: any) => {
			mark(ctx, HANDLER);
			const done = await called(
				load,
				id,
				kind,
				ctx,
				() => empty({ status: 404 }),
				(error) => ctx.request.reportError(error),
			);
			if ("result" in done) return callAnswer(done.result);
			if ("redirect" in done) return redirected("call", done.redirect);

			const { answer: given } = done;
			return (given instanceof BartokResponse && redirectOf(given)) || given;
		};

		const pattern = callPath(id);
		if (kind === "mutation") {
			routes = routes.post(pattern, params, front(), ...between, handler);
			continue;
		}

		const path = pattern + "/{key}" + QUERY_SUFFIX;
		routes = routes
			.get(path, params, front(), ...between, handler)
			.post(path, params, front(), ...between, handler);
	}

	return routes;
}

// What became of a call, as the browser is told.
function callAnswer(
	result: CallResult,
	headers?: Iterable<[string, string]>,
): BartokResponse {
	return answer(
		stringify({ pages: BUILD_ID, ...result }, WHOLE_MARKUP),
		result.ok ? 200 : result.status,
		headers ? [...headers] : [],
	);
}

// What the `onError` of such a route does with what was thrown on
// the way to the function: a before-load that stopped, or anything else
// of a level, which is reported.
function callFailed(error: unknown, ctx: any): any {
	const run = runs.get(ctx.request);
	// Thrown before anything of the levels ran, or while the call was
	// answered: Bartok's to answer and to report.
	if (!run || run.level === HANDLER) return;

	if (error instanceof Stop) {
		const { outcome } = error;
		return outcome instanceof RedirectOutcome
			? redirected("call", outcome)
			: callAnswer({ ok: false, status: outcome.status, data: outcome.data });
	}

	ctx.request.reportError(error);
	return callAnswer(callThrew(error));
}

// What its `afterHandler` does with a response that is not the call's: a
// hook of a level returned it, or a before-load. As for a page: a refusal
// or an error with a name is a call that was refused with it, and a
// redirect is said in the body.
function callReturned(response: unknown, ctx: any): any {
	const run = runs.get(ctx.request);
	if (!run || run.level === HANDLER) return;
	if (!(response instanceof BartokResponse)) return;

	const failure = failureIn(response, run.level);
	if (failure) {
		run.level = HANDLER;
		return callAnswer(
			{ ok: false, status: failure.status, data: failure.data },
			response.peekHeaders(),
		);
	}

	return redirectOf(response);
}

/**
 * Response headers whose values a page combines from every level, instead
 * of keeping the innermost level's value.
 */
export const LIST_HEADERS: Set<string> = new Set([
	"set-cookie",
	"vary",
	"link",
]);

type Settled = { value: unknown } | { error: unknown };

// A load or a before-load of both sides, held to what the browser can do
// with its result as well: there a response is nobody's to send.
function onTheServer(
	load: (context: any) => unknown,
	options: PageOptions,
	before = false,
) {
	return async (context: unknown) => {
		const value = await load(context);
		if (isAnswer(value)) {
			throw new Error(
				before
					? `A \`beforeLoad\` of the page ${options.pattern} returned a response, which only a \`serverBeforeLoad\` can return: \`beforeLoad\` also runs in the browser. Return values for \`locals\`, \`redirect()\`, \`refused()\`, \`NO_MATCH\`, or \`rewrite()\`.`
					: `A \`load\` of the page ${options.pattern} returned a response, which only a \`serverLoad\` can return: \`load\` also runs in the browser. Return data, \`loaded()\`, \`redirect()\`, \`refused()\`, \`NO_MATCH\`, or \`rewrite()\`.`,
			);
		}

		return value;
	};
}

// Whether a request for a page's data names the page among those that
// declined its path in the browser: the page's data declines then too, and
// the next page's answers. Only at the path that was asked for: after a
// rewrite the lookup begins again, as the browser's does.
function declinedIn(ctx: any, id: string | number | undefined): boolean {
	if (id === undefined) return false;
	const { request } = ctx;
	const query: string = request.queryString;
	if (!query.includes(DECLINED + "=")) return false;
	if (request.path !== request.originalPath) return false;
	const named = new URLSearchParams(query).get(DECLINED);
	return named !== null && named.split(",").includes(String(id));
}

async function settle(load: (ctx: any) => unknown, ctx: any): Promise<Settled> {
	try {
		return { value: await load(ctx) };
	} catch (error) {
		return { error };
	}
}

// What the `onError` of a page's route does with what was thrown on the
// way to the handler.
function failed(
	options: PageOptions,
	mode: Mode,
	error: unknown,
	ctx: any,
): any {
	const run = runs.get(ctx.request);
	// Thrown while the page was put together, or before anything of the
	// page ran: Bartok's to answer and to report.
	if (!run || run.level === HANDLER) return;

	if (error instanceof Stop) {
		const { outcome } = error;
		if (outcome instanceof RedirectOutcome) return redirected(mode, outcome);

		return respond(
			options,
			mode,
			run.ctx,
			{ level: run.level, status: outcome.status, data: outcome.data },
			undefined,
			run.form,
		);
	}

	ctx.request.reportError(error);
	return respond(
		options,
		mode,
		run.ctx,
		failureOf(run.level, error),
		undefined,
		run.form,
	);
}

// The failure of a level that something was thrown at. In development the
// browser is told what, to show it over the page.
function failureOf(level: number, error: unknown): Failure {
	const failure: Failure = { level, status: 500, data: undefined };
	const thrown = thrownOf(error);
	if (thrown) failure.thrown = thrown;
	return failure;
}

// What the `afterHandler` of a page's route does with a response that is
// not the page's: a hook of a level returned it, or a before-load.
//
// A refusal (`refusal()`) is a failure of that level, as if its before-load
// had refused. So is an error with a name, and the level's boundary is told
// the name. A redirect is a redirect. Anything else is the answer of who
// gave it, and so is an error with a name where an error map answers the
// name with something else.
function returned(
	options: PageOptions,
	mode: Mode,
	response: unknown,
	ctx: any,
): any {
	const run = runs.get(ctx.request);
	if (!run || run.level === HANDLER) return;
	// A typed response of somebody else's making is theirs.
	if (!(response instanceof BartokResponse)) return;

	const failure = failureIn(response, run.level);
	if (failure) {
		// The page answers from here on, so what it throws is not a level's.
		run.level = HANDLER;
		return respond(
			options,
			mode,
			run.ctx,
			failure,
			response.peekHeaders(),
			run.form,
		);
	}

	if (mode === "data") return redirectOf(response);
}

// The failure that a response is, at a level: a refusal, or an error with
// a name.
function failureIn(response: unknown, level: number): Failure | undefined {
	if (response instanceof RefusalResponse) {
		return { level, status: response.status, data: response.data };
	}

	if (!(response instanceof ErrorResponse)) return;

	const data: NamedFailure = {
		name: response.error as string,
		details: response.details,
	};
	return { level, status: response.status, data };
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

// A response that redirects, as the data route says it: its client would
// follow the response itself to a page. The other headers are kept, a
// cookie among them.
function redirectOf(response: BartokResponse): BartokResponse | undefined {
	if (!REDIRECTS.has(response.status)) return;

	const headers = response.peekHeaders();
	const to = headers?.get("location");
	if (!to) return;

	const payload: RedirectPayload = {
		pages: BUILD_ID,
		redirect: to,
		status: response.status,
	};
	return answer(
		stringify(payload),
		200,
		[...headers!].filter(([name]) => name !== "location"),
	);
}

function redirected(mode: Mode | "call", outcome: RedirectOutcome): any {
	if (mode !== "page") {
		const payload: RedirectPayload = {
			pages: BUILD_ID,
			redirect: outcome.to,
			status: outcome.status,
		};
		return answer(stringify(payload), 200, []);
	}

	// The core's redirect escapes what a header cannot carry, such as a letter
	// outside ASCII.
	return redirect(outcome.to, { status: outcome.status });
}

function answer(
	body: string,
	status: number,
	headers: [string, string][],
): BartokResponse {
	const response = new BartokResponse(body, { status, headers });
	response.contentType = "application/json";
	return response;
}

// Runs the loads and answers.
//
// `stopped` is given when a level's hooks or before-load failed: then the
// levels outside it are all that is loaded and shown. It may have headers
// of its own, which the answer has too.
//
// `form` is what became of a form that the request sent, which the page
// is told. One that was refused gives the page its status.
async function respond(
	options: PageOptions,
	mode: Mode,
	ctx: any,
	stopped: Failure | undefined,
	stoppedWith?: Iterable<[string, string]>,
	form?: FormResult,
): Promise<any> {
	const layouts = options.layouts ?? [];
	let failure = stopped;
	let failedWith = stoppedWith;
	// For a document alone. One that is no nonce fails the page here, before
	// a load is begun or anything is written with it.
	const nonce = mode === "page" ? nonceOf(ctx) : undefined;

	let pageModule =
		typeof options.page === "function" ? undefined : options.page;
	const levels: (LayoutModule | PageModule)[] = layouts.slice(
		0,
		failure ? failure.level : layouts.length,
	);

	if (!failure) {
		try {
			pageModule ??= await (options.page as () => Promise<PageModule>)();
			levels.push(pageModule);
		} catch (error) {
			// A page that cannot be imported has no boundary to offer.
			ctx.request.reportError(error);
			failure = failureOf(layouts.length, error);
		}
	}

	// A page that answers a form is where the form was sent from: the name
	// of the server form is no part of the page's address.
	const href = form ? withoutAction(hrefOf(ctx)) : hrefOf(ctx);

	// The before-loads of both sides, which are the server's for a document
	// and the browser's for everything else, as the loads of both sides
	// are: one after the other from the outermost, before any load, as the
	// browser runs them. What each returns is in the `locals` of the loads
	// of both sides from its level inward, and of no other load: a request
	// for the page's data has none of it. One that stops the page is a
	// failure of its level, as a `serverBeforeLoad` is, and where a hook
	// further in had stopped it already, the outer one has the say.
	const shared: object[] = [];
	if (mode === "page") {
		let so: object = {};
		for (let index = 0; index < levels.length; index++) {
			const before = (levels[index] as LayoutModule).beforeLoad;
			if (before) {
				const settled = await settle(
					onTheServer(before, options, true),
					argument(ctx, () => href, so) satisfies BeforeLoadContext,
				);
				const value = "value" in settled ? settled.value : undefined;
				if (isReroute(value)) return rerouted(value, ctx);
				if (value instanceof RedirectOutcome) return redirected(mode, value);
				const refused = value instanceof RefusedOutcome ? value : undefined;
				if ("error" in settled || refused) {
					if (refused) {
						failure = {
							level: index,
							status: refused.status,
							data: refused.data,
						};
					} else {
						const { error } = settled as { error: unknown };
						ctx.request.reportError(error);
						failure = failureOf(index, error);
					}

					failedWith = undefined;
					levels.length = index;
					break;
				}

				// A copy: what the levels outside were given stays theirs.
				if (value !== undefined && value !== null) so = { ...so, ...value };
			}

			shared.push(so);
		}
	}

	// What the `serverBeforeLoad`s returned, for each level's `serverLoad`:
	// that of the innermost layout from the level outward that has one.
	const own: object[] = [];
	// For a document the page's address is known already.
	const at = mode === "page" ? () => href : () => addressOf(ctx);
	const { localsAt } = runs.get(ctx.request) ?? {};
	for (let index = 0, so = NO_LOCALS; index < levels.length; index++) {
		so = localsAt?.[index] ?? so;
		own.push(so);
	}

	// All at once, and none of them rejects: one that nobody waits for
	// would be an unhandled rejection. A load of both sides is the server's
	// for a document, and the browser's for everything else: a request for
	// the page's data has nothing of its level.
	const loads = levels.map((level, index) =>
		level.serverLoad
			? settle(level.serverLoad, argument(ctx, at, own[index]!))
			: level.load && mode === "page"
				? settle(
						onTheServer(level.load, options),
						argument(ctx, () => href, shared[index]!) satisfies LoadContext,
					)
				: undefined,
	);

	// With the loads, for a document.
	const assets = mode === "page" ? needsOf(options, nonce, ctx) : undefined;

	const data: object[] = [];
	// What each level's load gave beside its data.
	const given: (LoadedOptions<object> | undefined)[] = [];

	// Read from the outside in, up to the first level that has no data.
	let read = 0;
	for (; read < levels.length; read++) {
		const settled = await loads[read];
		let props: object = {};
		let extras: LoadedOptions<object> | undefined;

		if (settled) {
			if ("error" in settled) {
				ctx.request.reportError(settled.error);
				failure = failureOf(read, settled.error);
				break;
			}

			const { value } = settled;
			if (isReroute(value) || value instanceof RedirectOutcome) {
				reportTheRest(loads, read + 1, ctx);
				return isReroute(value)
					? rerouted(value, ctx)
					: redirected(mode, value);
			}

			if (value instanceof RefusedOutcome) {
				failure = { level: read, status: value.status, data: value.data };
				break;
			}

			// A load that returns a response: as from a hook.
			if (isAnswer(value)) {
				failure = failureIn(value, read);
				if (failure) {
					failedWith = (value as BartokResponse).peekHeaders();
					break;
				}

				reportTheRest(loads, read + 1, ctx);
				return (
					(mode === "data" &&
						value instanceof BartokResponse &&
						redirectOf(value)) ||
					value
				);
			}

			if (value instanceof LoadedOutcome) {
				props = value.props;
				extras = value.options;
			} else if (value !== undefined && value !== null) {
				props = value;
			}
		}

		data.push(props);
		given.push(extras);
	}

	reportTheRest(loads, read + 1, ctx);

	const { renderer } = options;
	let threw = false;
	// What the plugins have for this document: asked once, however many
	// times the page is rendered.
	let hooks: ServerRenderHooks[] | undefined;

	// Once, unless what is rendered throws: then again with that as a
	// failure, a level further out each time (below).
	for (;;) {
		// What the levels that are shown say with their data.
		const common: object = {};
		// The level of the innermost load that set each value, for the
		// browser, whose own loads set values too: the one further in wins
		// there as here.
		let setAt: Record<string, number> | undefined;
		const headers = new Map<string, string[]>();
		let status = form && !form.ok ? form.status : 200;
		for (let level = 0; level < data.length; level++) {
			const extras = given[level];
			Object.assign(common, levels[level]!.common, extras?.common);
			if (extras?.common) {
				for (const key of Object.keys(extras.common)) {
					(setAt ??= {})[key] = level;
				}
			}

			if (extras?.status !== undefined) status = extras.status;
			if (extras?.headers) fold(headers, Object.entries(extras.headers));
		}

		if (failure) status = failure.status;
		// The last, so what failed has the last word on a header.
		if (failedWith) fold(headers, failedWith);
		const payload: PagePayload = {
			pages: BUILD_ID,
			route: options.id ?? options.pattern,
			// A copy without a prototype would not be written.
			params: { ...ctx.params },
			data,
			common,
		};
		const rendered = renderedOf(ctx, mode === "data", form !== undefined);
		if (rendered !== undefined) payload.rendered = rendered;
		if (setAt) payload.setAt = setAt;
		if (failure) payload.failure = failure;
		if (form) payload.form = form;

		// A document that the server renders has the HTML of a `markup()`
		// value in the page, and its data refers to that element. Anything
		// else has the HTML in the data.
		const marks =
			mode === "data" || options.mode === "client"
				? undefined
				: documentMarkups();
		const body = stringify(payload, marks ? marks.reducers : WHOLE_MARKUP);
		const pairs = pairsOf(headers);

		if (mode === "data") return answer(body, status, pairs);

		// What the levels say of the head, which is known before anything is
		// rendered: it is made of the data alone.
		const head = renderHead(
			mergeHead(headOf(layouts, pageModule, payload, href)),
			nonce,
		);
		// A page that is the browser's to render: the shell, with what was
		// loaded.
		if (options.mode === "client") {
			return html(
				renderDocument("", body, await assets!, head, nonce) as string,
				{ status, headers: pairs },
			);
		}

		// How the page is rendered: what the levels that are shown say, the
		// inner over the outer. A level that failed says nothing, as of the
		// head: its context may not be whole.
		let how: RenderOptions = NO_OPTIONS;
		for (const level of failure
			? levels.slice(0, Math.max(failure.level, 0))
			: levels) {
			const said = level.renderOptions;
			if (said !== undefined) {
				how = {
					...how,
					...(typeof said === "function" ? await said(ctx) : said),
				};
			}
		}
		// The scripts of the page are the document's to write, unless the
		// renderer takes them, to have them run while its stream comes.
		let needs = await assets!;
		let taken = false;
		let root;
		if (!hooks) {
			hooks = [];
			for (const render of options.render ?? []) {
				const given = await render(ctx, {
					nonce,
					get services() {
						return servicesOf(ctx);
					},
				});
				if (given) hooks.push(given);
			}
		}

		try {
			root = await renderer.render(
				[
					// Around every level, and around a boundary in the place of one.
					...hooks.flatMap(({ wrap }) => (wrap ? [wrap] : [])),
					...plan(layouts, pageModule, payload, renderer.Boundary),
				],
				{
					navigation: stillNavigation(href),
					forms: stillForms(form),
					refetch: stillRefetch(),
					params: payload.params,
					pattern: options.pattern,
					rendered: renderedUrlOf(payload, href),
					markups: marks!.markups,
					context: ctx,
					// Made when a component reads them, and not before.
					get services() {
						return servicesOf(ctx);
					},
				},
				how,
				{
					take() {
						const { modules } = needs;
						needs = { ...needs, scripts: "", modules: [] };
						taken = true;
						return modules;
					},
					nonce,
				},
			);
			// A stream all the same: read to its end, so that the page is
			// whole.
			if (how.stream === false && typeof root !== "string") {
				root = await new Response(root).text();
			}
		} catch (error) {
			// A component threw while it was rendered. On the server nobody
			// says which, so the levels are tried from the inside out: the
			// page failed, and if that throws as well, the layout around it,
			// and so on. What is shown in the end is the boundary of the
			// outermost level that throws, as in the browser, where the
			// renderer says the level. A boundary that throws itself is
			// passed in the same way.
			//
			// Each try renders everything again. A page that does not throw
			// is rendered once and pays nothing.
			const level: number = failure ? failure.level - 1 : layouts.length;
			// The renderer's own boundary threw, with no layout around it:
			// nothing is left to show. Bartok answers, and says this one.
			if (level < -1) throw error;
			// The first is said, and in development the browser is told of
			// that one. Those after it are mostly the same again.
			const first = threw ? failure?.thrown : undefined;
			if (!threw) ctx.request.reportError(error);
			threw = true;

			failure = failureOf(level, error);
			if (first) failure.thrown = first;
			// As for a level whose load threw: nothing of the levels inside
			// is sent, and no header of what had failed before.
			failedWith = undefined;
			data.length = Math.min(data.length, Math.max(level, 0));
			continue;
		}

		// What the plugins have for the head, now that what is sent first has
		// been rendered: after everything else there.
		let extra = "";
		for (const hook of hooks) extra += hook.head?.() ?? "";
		if (extra) needs = { ...needs, head: needs.head + extra };
		const writers = hooks.filter((hook) => hook.beforeFlush);

		const document = renderDocument(
			root,
			body,
			needs,
			head,
			nonce,
			// Scripts that the renderer has may run before the document ends.
			taken || typeof root !== "string",
			writers.length > 0
				? () => {
						let said = "";
						for (const hook of writers) said += hook.beforeFlush!() ?? "";
						return said;
					}
				: undefined,
			// The values that no component rendered, once the page is whole.
			marks!.rest,
		);
		if (typeof document === "string") {
			return html(document, { status, headers: pairs });
		}

		// What the renderer sends bit by bit is sent on as it comes.
		const response = new BartokResponse(document, {
			status,
			headers: pairs,
		});
		response.contentType = "text/html;charset=UTF-8";
		return response;
	}
}

const NO_OPTIONS: RenderOptions = {};

// The nonce of the content security policy that the response is sent with:
// what a hook before the pages put into the context as `cspNonce`. It is
// read from the context, and is no option of a level's rendering, since a
// document can be one that no level has a say in: the shell of a page that
// the browser renders, and a page whose outermost layout failed. A policy
// would refuse the scripts of those.
//
// It is held to what a policy can name, which is what base64 is written
// with. So nothing that is written with it has to escape it, a plugin's
// HTML among it, whatever the app made it of (a header that a proxy set,
// which a client can send too).
function nonceOf(ctx: any): string | undefined {
	const nonce: unknown = ctx.cspNonce;
	// A request without a policy.
	if (nonce === undefined || nonce === null || nonce === "") return;
	if (typeof nonce !== "string" || !NONCE.test(nonce)) {
		throw new TypeError(
			"`cspNonce` must be a base64 value, which a content security policy can name: " +
				"letters, digits, `+`, `/`, `-`, and `_`, with up to two `=` at the end, " +
				`such as the result of \`crypto.randomUUID()\`. Received ${JSON.stringify(nonce)}`,
		);
	}

	return nonce;
}

// `base64-value` of the Content Security Policy's grammar.
const NONCE = /^[A-Za-z0-9+/_-]+={0,2}$/;

// What the levels of a page and the entry of the browser need in a
// document. A page is still a page without them.
function needsOf(
	options: PageOptions,
	nonce: string | undefined,
	ctx: any,
): Promise<RenderedAssets> {
	return Promise.all(
		(options.assets ?? []).map(async (load) => (await load()).default),
	)
		.then((all) => renderAssets(all, nonce))
		.catch((error: unknown): RenderedAssets => {
			ctx.request.reportError(error);
			return { head: "", scripts: "", modules: [] };
		});
}

// The document of a page that is the browser's to render and has nothing
// of the server in it: an empty root and no data. Its head has what the
// levels say of it without the page's data, which is a `head` that is an
// object: a script that has to run before anything is painted (the one
// of a dark mode) is there for the shell too. A `head` that is a function
// is called in the browser, when the page is there.
async function shell(options: PageOptions, ctx: any): Promise<any> {
	const { page } = options;
	const levels = [
		...(options.layouts ?? []),
		typeof page === "function" ? await page() : page,
	];
	const nonce = nonceOf(ctx);

	return html(
		renderDocument(
			"",
			undefined,
			await needsOf(options, nonce, ctx),
			renderHead(
				mergeHead(
					levels.flatMap(({ head }) =>
						head && typeof head === "object" ? [head] : [],
					),
				),
				nonce,
			),
			nonce,
		) as string,
	);
}

// The URL that the browser asked for: the path as it came, before a
// rewrite, since that is where the browser is.
function hrefOf(ctx: any): string {
	const { request } = ctx;
	const url: URL | null = request.toURL();
	if (url) {
		url.pathname = request.originalPath;
		return url.href;
	}

	// A host that is none. The page is still somewhere.
	return `${request.scheme}://localhost${request.originalPath}${request.queryString}`;
}

// The page's address, as the browser has it, for the `url` of a load or a
// before-load of the server: the path as it came, before a rewrite. For a
// request for the page's data it is the page's own path, so that a load is
// given the same URL for a navigation as for a document. The name of a
// server form and the pages that declined in the browser are no part of
// it.
function addressOf(ctx: any): string {
	const { request } = ctx;
	const path = pagePathOf({ path: request.originalPath });
	let query: string = request.queryString;
	const submitted = request.method === "POST" && query.includes(ACTION + "=");
	const declined = query.includes(DECLINED + "=");
	if (submitted || declined) {
		const left = new URLSearchParams(query);
		if (submitted) left.delete(ACTION);
		if (declined) left.delete(DECLINED);
		const kept = left.toString();
		query = kept === "" ? "" : "?" + kept;
	}

	const url: URL | null = request.toURL();
	if (url) {
		url.pathname = path;
		url.search = query;
		return url.href;
	}

	// A host that is none. The page is still somewhere.
	return `${request.scheme}://localhost${path}${query}`;
}

// The path and the query string that the page is rendered for: the path
// as it is now, after a rewrite, and the page's own for a request for its
// data. The name of a server form is no part of it, as of the page's
// address. A document always has it, since a document can be kept as a file
// and sent at another address. The browser knows which page it asked the
// data of, so the data has it after a rewrite alone.
function renderedOf(
	ctx: any,
	asked: boolean,
	submitted: boolean,
): string | undefined {
	const { request } = ctx;
	if (asked && request.path === request.originalPath) return undefined;

	const path = pagePathOf(request);
	const query: string = request.queryString;
	// Neither the name of a server form nor the pages that declined in the
	// browser are a part of the page's address.
	const declined = query.includes(DECLINED + "=");
	if ((!submitted && !declined) || query === "") return path + query;

	const left = new URLSearchParams(query);
	if (submitted) left.delete(ACTION);
	if (declined) left.delete(DECLINED);
	const kept = left.toString();
	return kept === "" ? path : path + "?" + kept;
}

// What the loads that nobody reads threw is still said.
function reportTheRest(
	loads: (Promise<Settled> | undefined)[],
	from: number,
	ctx: any,
): void {
	for (let i = from; i < loads.length; i++) {
		void loads[i]?.then((settled) => {
			if ("error" in settled) ctx.request.reportError(settled.error);
		});
	}
}

function fold(
	headers: Map<string, string[]>,
	given: Iterable<[string, string]>,
): void {
	for (const [name, value] of given) {
		const key = name.toLowerCase();
		const values = headers.get(key);
		if (values && LIST_HEADERS.has(key)) values.push(value);
		else headers.set(key, [value]);
	}
}

function pairsOf(headers: Map<string, string[]>): [string, string][] {
	const pairs: [string, string][] = [];
	for (const [name, values] of headers) {
		// A cookie is a header of its own, whatever else is a list.
		if (name === "set-cookie") {
			for (const value of values) pairs.push([name, value]);
		} else {
			pairs.push([name, values.join(", ")]);
		}
	}

	return pairs;
}
