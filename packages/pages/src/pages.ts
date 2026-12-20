import {
	BartokResponse,
	chain,
	empty,
	ErrorResponse,
	html,
	plugin,
	responseProtocol,
	rewrite,
	type BaseContext,
	type NoMatch,
	type PathParams,
	type Rewrite,
} from "bartokjs";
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
	type GivenBy,
	type LoadedOptions,
} from "./outcome.ts";
import {
	BUILD_ID,
	DATA_PREFIX,
	DATA_SUFFIX,
	dataPath,
	pagePathOf,
	type Failure,
	type NamedFailure,
	type PagePayload,
	type RedirectPayload,
} from "./payload.ts";
import { callPattern, QUERY_SUFFIX, type CallResult } from "./call.ts";
import { stillForms, withoutAction, type FormResult } from "./form.ts";
import { stillNavigation } from "./navigation.ts";
import { headOf, plan, type BoundaryHead, type BoundaryProps } from "./plan.ts";
import { stillRefetch } from "./refetch.ts";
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
 * A module with a layout. Everything in it is optional.
 *
 * `Component` is what the page's renderer takes for a component.
 */
export interface LayoutModule<Component = unknown> {
	/** The component. Without one the level is there for its data alone. */
	readonly default?: Component;
	/** Shown in the place of a level that failed, this one or one inside. */
	readonly Boundary?: Component;
	/** What the level says of the document's head. */
	readonly head?: HeadOf<any, any>;
	/** The same, while the level's `Boundary` is shown. */
	readonly boundaryHead?: BoundaryHead;
	/** What the level reads from below, with what it is when nobody says. */
	readonly common?: object;
	/** Hooks for the pages under the layout: a chain. */
	readonly serverHooks?: unknown;
	/** How the pages under the layout are rendered: see `RenderOptionsOf`. */
	readonly renderOptions?: RenderOptionsOf;
	/** Runs before the loads, after those of the levels outside. */
	readonly serverBeforeLoad?: (ctx: any) => unknown;
	/** Gives the level's data. The loads of a page's levels run together. */
	readonly serverLoad?: (ctx: any) => unknown;
	/**
	 * The load of the browser, which gives the level's data there in the
	 * place of the server's (`ClientLoadContext`). The server reads nothing
	 * of it: it renders with what `serverLoad` gave.
	 */
	readonly clientLoad?: (context: any) => unknown;
	/**
	 * The before-load of the browser, which runs there before the server
	 * is asked and before the loads (`ClientBeforeLoadContext`). The server
	 * reads nothing of it.
	 */
	readonly clientBeforeLoad?: (context: any) => unknown;
}

/** A module with a page: its default export is the page's component. */
export interface PageModule<Component = unknown> {
	readonly default: Component;
	readonly Boundary?: Component;
	readonly head?: HeadOf<any, any>;
	readonly boundaryHead?: BoundaryHead;
	/** A fixed value for the common part, for a page without a load. */
	readonly common?: object;
	readonly serverHooks?: unknown;
	readonly renderOptions?: RenderOptionsOf;
	readonly serverLoad?: (ctx: any) => unknown;
	readonly clientLoad?: (context: any) => unknown;
}

/**
 * The `renderOptions` that a page or a layout exports: how the page is to
 * be rendered, or a function that says it from the context of the request
 * (a crawler is sent the page whole), which is waited for. The server's
 * alone, and asked only when a document is rendered. What the levels say is one object, the
 * inner level's over the outer's, key by key, which the page's renderer
 * is given: so it may have what a renderer reads and the pages do not
 * know of.
 */
export type RenderOptionsOf<
	Ctx = any,
	Options extends RenderOptions = RenderOptions,
> = Options | ((ctx: Ctx) => Options | Promise<Options>);

export interface PageOptions<Component = unknown> {
	/** The pattern of the page's route, in Bartok's notation. */
	pattern: string;
	/**
	 * What renders the page: a UI library on the server. It is the page's
	 * own, so pages of one app may have different ones, as long as a
	 * layout's pages all have the same.
	 */
	renderer: ServerRenderer<Component>;
	/**
	 * What the page is called in what the browser is told (the `route` of
	 * the payload), which is how the browser knows which page was rendered.
	 * The pattern, unless something else is given.
	 */
	id?: string | number;
	/** The modules of the page's layouts, the outermost first. */
	layouts?: readonly LayoutModule<NoInfer<Component>>[];
	/**
	 * The page's module, or a function that imports it. A page with
	 * `serverHooks` is given as a module: a hook has to be there when the
	 * route is made.
	 */
	page:
		| PageModule<NoInfer<Component>>
		| (() => Promise<PageModule<NoInfer<Component>>>);
	/**
	 * The hooks and the before-loads of the levels, in the order of the
	 * levels: `serverHooks` are used, and a before-load is a `derive` or a
	 * `refine` of `locals` (see `first` and `further`).
	 */
	chain?: unknown;
	/**
	 * What imports what each level needs in the document, and the entry of
	 * the browser: `() => import("./layout.tsx?assets")`. Without any, a
	 * page is what was rendered and its data, with no script and no style.
	 */
	assets?: readonly (() => Promise<{ readonly default: Assets }>)[];
	/**
	 * Whether the page has a data route. A page with nothing of the server
	 * (no hooks, no before-load and no load at any level) needs none.
	 */
	data?: boolean;
	/**
	 * The server forms that a form of the page can be sent to (`forms()`).
	 * With them the page has two more routes, for a POST: its own path for
	 * a form without scripts, which is answered with the page, and the path
	 * of its data for one that a script sends. A `client` page has the
	 * second alone: it has no form before its script runs.
	 *
	 * A server form runs where the table says: before a level of the page,
	 * after the hooks and the before-loads of the levels outside it, or
	 * after those of every level.
	 */
	forms?: FormTable;
	/**
	 * Who renders the page. `"hydrate"`, unless something else is given:
	 * the server renders it and the browser takes it over. `"client"`: the
	 * browser renders it, and its document is a shell, with an empty root
	 * and what the page's levels need (styles, modules, the browser's
	 * entry). The renderer is not asked for such a page, and neither are
	 * the components of its levels, which the server's modules need not
	 * have. Whether a level has a `Boundary` is still read, for the head of
	 * a page that failed: anything but `undefined` says that it has.
	 */
	mode?: "hydrate" | "client";
	/**
	 * For a `client` page, what its document has beside the shell.
	 *
	 * Without this, nothing of the page runs for its document, which is the
	 * same whoever asks: no hook of a level, no before-load and no load.
	 * Of the head it has what the levels say without the page's data: a
	 * `head` that is an object, and none that is a function.
	 * The browser finds the page by its path and asks for its data, where
	 * it has any, and what guards the page is asked then.
	 *
	 * With `true` the levels' hooks and loads run for the document as for
	 * any page's, so it has the page's status and headers, its head and
	 * its data, and a redirect is one of the document.
	 */
	load?: boolean;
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
 * A hook (a `beforeHandler`) that says that the hooks of a level begin. It
 * goes before the `serverHooks` of every level but the outermost, so that
 * what one of them throws is known to be that level's.
 *
 * A form that was sent to a server form which is not behind that level runs
 * here, before the level's hooks: the hook then waits for it, and answers
 * in the page's place when the function redirected.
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

type BeforeLoad = (ctx: any) => unknown;
// The responses among what a before-load returns: it is the chain that
// they are returned into, as from any hook.
type AnswerOf<F> = F extends (...args: any[]) => infer R
	? Extract<Awaited<R>, Answer>
	: never;
type LocalsOf<Ctx> = Ctx extends { locals: infer Locals } ? Locals : {};
// The context that a before-load takes. One that takes none is given any.
type CtxIn<F> = F extends (ctx: infer Ctx) => unknown ? Ctx : never;

/**
 * Makes a `derive` of the outermost before-load: `derive("locals",
 * first(level, serverBeforeLoad))`. What it returns is the `locals` of the
 * levels from there on.
 */
export function first<F extends BeforeLoad>(
	level: number,
	fn: F,
): (ctx: CtxIn<F>) => Promise<GivenBy<F> | AnswerOf<F> | NoMatch | Rewrite> {
	return async (ctx) => {
		const run = mark(ctx, level);
		if (run.due !== undefined && run.due <= level) {
			const answered = await sendForm(run, ctx);
			if (answered !== undefined) return answered as AnswerOf<F>;
		}

		const given = stopOrGiven(await fn(ctx));
		if (isReroute(given)) return rerouted(given, ctx);
		// A copy: the before-loads further in assign into it.
		return (isAnswer(given) ? given : { ...given }) as GivenBy<F>;
	};
}

/**
 * Makes a `refine` of a before-load further in: `refine("locals",
 * further(level, serverBeforeLoad))`. What it returns is assigned into the
 * `locals` that are there, so a context is made once for a request.
 */
export function further<F extends BeforeLoad>(
	level: number,
	fn: F,
): (
	ctx: CtxIn<F>,
) => Promise<
	(LocalsOf<CtxIn<F>> & GivenBy<F>) | AnswerOf<F> | NoMatch | Rewrite
> {
	return async (ctx) => {
		const run = mark(ctx, level);
		if (run.due !== undefined && run.due <= level) {
			const answered = await sendForm(run, ctx);
			if (answered !== undefined) return answered as AnswerOf<F>;
		}

		const given = stopOrGiven(await fn(ctx));
		if (isReroute(given)) return rerouted(given, ctx);
		return (
			isAnswer(given) ? given : Object.assign(ctx.locals, given)
		) as LocalsOf<CtxIn<F>> & GivenBy<F>;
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
 * What a chain of a level needs to begin with: the context of a request,
 * with the parameters of the level's path.
 */
export type Within<Pattern extends string> = BaseContext & {
	params: PathParams<Pattern>;
};

/**
 * The context that the handler of a chain is given: what a level's load,
 * or its before-load, has for a context.
 */
export type CtxOf<C> = C extends {
	createHandler(handler: (ctx: infer Ctx) => any): any;
}
	? Ctx
	: never;

/**
 * The routes of a page: one that renders it, and one that gives the data
 * it is rendered with.
 *
 * A request for either goes through the hooks and the before-loads of the
 * page's levels, from the outside in. Then the loads of all levels run
 * together. The outermost level that does not give data decides: `NO_MATCH`
 * and a rewrite are Bartok's, a redirect is a redirect, and a refusal or
 * something thrown puts a `Boundary` in the place of that level, with the
 * layouts outside it around it.
 *
 * The page's renderer is given what the levels that are shown say of how
 * the page is rendered (`renderOptions`), the inner over the outer.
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
			runs.set(ctx.request, { mode, level: 0, ctx });
		},
	) =>
		chain()
			.onError((error, ctx) => failed(options, mode, error, ctx))
			.afterHandler((response, ctx) => returned(options, mode, response, ctx))
			.beforeHandler(begin as (ctx: any) => any);

	const handler = (mode: Mode) => (ctx: any) => {
		mark(ctx, HANDLER);
		return respond(options, mode, ctx, undefined);
	};

	// A form that was sent. Its server form runs behind the layouts above
	// its own module: before the first level of the page that is not one of
	// them (`entering()`, `first()` and `further()` see to that), or here,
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
	routes =
		client && !options.load
			? routes.get(pattern, (ctx: any) => shell(options, ctx))
			: routes.get(pattern, front("page"), ...between, handler("page"));
	if (forms && !client) {
		// The form is read when its server form is to run: one that is
		// refused before that is not read.
		routes = routes.post(pattern, sent("page"), ...between, submitted("page"));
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

/**
 * The mutations or the queries that are behind the same layouts, for
 * `mutations()` and `queries()`.
 */
export interface CallsOptions {
	/**
	 * The path that the pages under those layouts have in common, as a
	 * pattern. The functions are routes under it, so that the layouts'
	 * hooks have its parameters.
	 */
	prefix: string;
	/** The hooks and the before-loads of those layouts: their chain. */
	chain?: unknown;
	/** What imports the module of each function, by its name. */
	load: Readonly<Record<string, () => Promise<unknown>>>;
}

/**
 * The routes of mutations (`serverMutation()`): one for each, which the
 * browser posts to when the function is called there.
 *
 * A request goes through the hooks and the before-loads of the layouts
 * above the mutation's module, as a request for one of their pages does,
 * and what stops it there stops the call: the browser is told of a
 * refusal and of a redirect in the answer's body, and rejects the call.
 */
export function mutations(options: CallsOptions): ReturnType<typeof plugin> {
	return callRoutes(options, "mutation");
}

/**
 * The routes of queries (`serverQuery()`), behind their layouts as those
 * of mutations are. A query has two, at one path that ends with a name
 * for what it is called with (which the server does not read): one for a
 * GET, with that in the query string, and one for a POST, for what would
 * make too long an address.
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
				runs.set(ctx.request, { mode: "call", level: 0, ctx });
			}) as (ctx: any) => any);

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

		const pattern = callPattern(options.prefix, id);
		if (kind === "mutation") {
			routes = routes.post(pattern, front(), ...between, handler);
			continue;
		}

		const path = pattern + "/{key}" + QUERY_SUFFIX;
		routes = routes
			.get(path, front(), ...between, handler)
			.post(path, front(), ...between, handler);
	}

	return routes;
}

// What became of a call, as the browser is told.
function callAnswer(
	result: CallResult,
	headers?: Iterable<[string, string]>,
): BartokResponse {
	return answer(
		stringify({ pages: BUILD_ID, ...result }),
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
// hook of a level returned it, or a before-load. As for a page: an error
// with a name is a call that was refused with it, and a redirect is said
// in the body.
function callReturned(response: unknown, ctx: any): any {
	const run = runs.get(ctx.request);
	if (!run || run.level === HANDLER) return;
	if (!(response instanceof BartokResponse)) return;

	const failure = named(response, run.level);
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
 * The headers of which a page has what every level gave, and not what the
 * innermost one did.
 */
export const LIST_HEADERS: Set<string> = new Set([
	"set-cookie",
	"vary",
	"link",
]);

type Settled = { value: unknown } | { error: unknown };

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
// An error with a name is a failure of that level, as if its before-load
// had refused, and the level's boundary is told the name. A redirect is a
// redirect. Anything else is the answer of who gave it, and so are these
// two where an error map answers the name with something else.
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

	const failure = named(response, run.level);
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

// The failure that an error with a name is, at a level.
function named(response: unknown, level: number): Failure | undefined {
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

	return empty({ status: outcome.status, headers: { location: outcome.to } });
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

	// All at once, and none of them rejects: one that nobody waits for
	// would be an unhandled rejection.
	const loads = levels.map((level) =>
		level.serverLoad ? settle(level.serverLoad, ctx) : undefined,
	);

	// With the loads, for a document.
	const assets = mode === "page" ? needsOf(options, ctx) : undefined;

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
				failure = named(value, read);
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
	// A page that answers a form is where the form was sent from: the name
	// of the server form is no part of the page's address.
	const href = form ? withoutAction(hrefOf(ctx)) : hrefOf(ctx);
	let threw = false;

	// Once, unless what is rendered throws: then again with that as a
	// failure, a level further out each time (below).
	for (;;) {
		// What the levels that are shown say with their data.
		const common: object = {};
		const headers = new Map<string, string[]>();
		let status = form && !form.ok ? form.status : 200;
		for (let level = 0; level < data.length; level++) {
			const extras = given[level];
			Object.assign(common, levels[level]!.common, extras?.common);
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
		if (failure) payload.failure = failure;
		if (form) payload.form = form;

		const body = stringify(payload);
		const pairs = pairsOf(headers);

		if (mode === "data") return answer(body, status, pairs);

		// What the levels say of the head, which is known before anything is
		// rendered: it is made of the data alone.
		const head = renderHead(
			mergeHead(headOf(layouts, pageModule, payload, href)),
		);
		// A page that is the browser's to render: the shell, with what was
		// loaded.
		if (options.mode === "client") {
			return html(renderDocument("", body, await assets!, head) as string, {
				status,
				headers: pairs,
			});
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
		try {
			root = await renderer.render(
				plan(layouts, pageModule, payload, renderer.Boundary),
				{
					navigation: stillNavigation(href),
					forms: stillForms(form),
					refetch: stillRefetch(),
				},
				how,
				{
					take() {
						const { modules } = needs;
						needs = { ...needs, scripts: "", modules: [] };
						taken = true;
						return modules;
					},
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

		const document = renderDocument(
			root,
			body,
			needs,
			head,
			// Scripts that the renderer has may run before the document ends.
			taken || typeof root !== "string",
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

// What the levels of a page and the entry of the browser need in a
// document. A page is still a page without them.
function needsOf(options: PageOptions, ctx: any): Promise<RenderedAssets> {
	return Promise.all(
		(options.assets ?? []).map(async (load) => (await load()).default),
	)
		.then(renderAssets)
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

	return html(
		renderDocument(
			"",
			undefined,
			await needsOf(options, ctx),
			renderHead(
				mergeHead(
					levels.flatMap(({ head }) =>
						head && typeof head === "object" ? [head] : [],
					),
				),
			),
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
