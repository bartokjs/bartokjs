import {
	BartokResponse,
	chain,
	empty,
	html,
	plugin,
	type BaseContext,
	type NoMatch,
	type PathParams,
	type Rewrite,
} from "@bartokjs/bartok";
import { stringify } from "devalue";
import { h, type ComponentType, type VNode } from "preact";
import { renderDocument } from "./document.ts";
import {
	isReroute,
	LoadedOutcome,
	RedirectOutcome,
	RefusedOutcome,
	type GivenBy,
	type LoadedOptions,
} from "./outcome.ts";

/** What a `Boundary` is given: the status, and the data of a refusal. */
export interface BoundaryProps {
	status: number;
	data: unknown;
}

/** A module with a layout. Everything in it is optional. */
export interface LayoutModule {
	/** The component. Without one the level is there for its data alone. */
	readonly default?: ComponentType<any>;
	/** Shown in the place of a level that failed, this one or one inside. */
	readonly Boundary?: ComponentType<BoundaryProps>;
	/** What the level reads from below, with what it is when nobody says. */
	readonly common?: object;
	/** Hooks for the pages under the layout: a chain. */
	readonly serverHooks?: unknown;
	/** Runs before the loads, after those of the levels outside. */
	readonly serverBeforeLoad?: (ctx: any) => unknown;
	/** Gives the level's data. The loads of a page's levels run together. */
	readonly serverLoad?: (ctx: any) => unknown;
}

/** A module with a page: its default export is the page's component. */
export interface PageModule {
	readonly default: ComponentType<any>;
	readonly Boundary?: ComponentType<BoundaryProps>;
	/** A fixed value for the common part, for a page without a load. */
	readonly common?: object;
	readonly serverHooks?: unknown;
	readonly serverLoad?: (ctx: any) => unknown;
}

export interface PageOptions {
	/** The pattern of the page's route, in Bartok's notation. */
	pattern: string;
	/** The modules of the page's layouts, the outermost first. */
	layouts?: readonly LayoutModule[];
	/**
	 * The page's module, or a function that imports it. A page with
	 * `serverHooks` is given as a module: a hook has to be there when the
	 * route is made.
	 */
	page: PageModule | (() => Promise<PageModule>);
	/**
	 * The hooks and the before-loads of the levels, in the order of the
	 * levels: `serverHooks` are used, and a before-load is a `derive` or a
	 * `refine` of `locals` (see `first` and `further`).
	 */
	chain?: unknown;
	/**
	 * Whether the page has a data route. A page with nothing of the server
	 * (no hooks, no before-load and no load at any level) needs none.
	 */
	data?: boolean;
}

type Mode = "page" | "data";

// Where the run of a request has got to. A chain is shared by the pages
// under a layout, so what it finds out is kept by the request, for the
// page's own hooks to read.
interface Run {
	// The level whose hooks or before-load are running, or `HANDLER`.
	level: number;
	// The context as the last one to mark was given it.
	ctx: any;
}

const HANDLER = -1;
const runs = new WeakMap<object, Run>();

function mark(ctx: any, level: number): void {
	const run = runs.get(ctx.request);
	if (run) {
		run.level = level;
		run.ctx = ctx;
	} else {
		runs.set(ctx.request, { level, ctx });
	}
}

/**
 * A hook (a `beforeHandler`) that says that the hooks of a level begin. It
 * goes before the `serverHooks` of every level but the outermost, so that
 * what one of them throws is known to be that level's.
 */
export function entering(level: number): (ctx: object) => void {
	return (ctx) => mark(ctx, level);
}

// What a before-load stopped with, on its way to the `onError` of the page.
class Stop {
	constructor(readonly outcome: RedirectOutcome | RefusedOutcome) {}
}

type BeforeLoad = (ctx: any) => unknown;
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
): (ctx: CtxIn<F>) => Promise<GivenBy<F> | NoMatch | Rewrite> {
	return async (ctx) => {
		mark(ctx, level);
		const given = stopOrGiven(await fn(ctx));
		// A copy: the before-loads further in assign into it.
		return (isReroute(given) ? given : { ...given }) as GivenBy<F>;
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
) => Promise<(LocalsOf<CtxIn<F>> & GivenBy<F>) | NoMatch | Rewrite> {
	return async (ctx) => {
		mark(ctx, level);
		const given = stopOrGiven(await fn(ctx));
		return (
			isReroute(given) ? given : Object.assign(ctx.locals, given)
		) as LocalsOf<CtxIn<F>> & GivenBy<F>;
	};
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
 */
export function page(options: PageOptions): ReturnType<typeof plugin> {
	const { pattern } = options;

	const front = (mode: Mode) =>
		chain()
			.onError((error, ctx) => failed(options, mode, error, ctx))
			.beforeHandler((ctx) => {
				runs.set(ctx.request, { level: 0, ctx });
			});

	const handler = (mode: Mode) => (ctx: any) => {
		mark(ctx, HANDLER);
		return respond(options, mode, ctx, undefined);
	};

	// The routes are not in the type: nothing asks them through a typed
	// client yet.
	let routes: any = plugin();
	const between = options.chain === undefined ? [] : [options.chain];
	routes = routes.get(pattern, front("page"), ...between, handler("page"));

	if (options.data === false) return routes;

	const rest = REST.exec(pattern)?.[1];
	if (rest === undefined) {
		return routes.get(
			pattern === "/" ? PREFIX + SUFFIX : PREFIX + pattern + SUFFIX,
			front("data"),
			...between,
			handler("data"),
		);
	}

	// A pattern cannot go on after `{+rest}`, so the route takes the suffix
	// as a part of the rest. It is taken off before a hook of the levels
	// reads the parameter.
	return routes.get(
		PREFIX + pattern,
		front("data").beforeHandler((ctx: any) => {
			const value: string = ctx.params[rest];
			if (!value.endsWith(SUFFIX)) return empty({ status: 404 });
			ctx.params[rest] = value.slice(0, -SUFFIX.length);
		}),
		...between,
		handler("data"),
	);
}

const PREFIX = "/_app/data";
const SUFFIX = "/data.json";

// The name of the `{+rest}` that a pattern ends in
const REST = /\{\+([^}]+)\}$/;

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
	return PREFIX + pathname.slice(0, end) + SUFFIX;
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

interface Failure {
	// The level in whose place a boundary is shown.
	level: number;
	status: number;
	data: unknown;
}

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

		return respond(options, mode, run.ctx, {
			level: run.level,
			status: outcome.status,
			data: outcome.data,
		});
	}

	ctx.request.reportError(error);
	return respond(options, mode, run.ctx, {
		level: run.level,
		status: 500,
		data: undefined,
	});
}

function redirected(mode: Mode, outcome: RedirectOutcome): any {
	if (mode === "data") {
		return answer(
			stringify({ redirect: outcome.to, status: outcome.status }),
			200,
			[],
		);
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
// levels outside it are all that is loaded and shown.
async function respond(
	options: PageOptions,
	mode: Mode,
	ctx: any,
	stopped: Failure | undefined,
): Promise<any> {
	const layouts = options.layouts ?? [];
	let failure = stopped;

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
			failure = { level: layouts.length, status: 500, data: undefined };
		}
	}

	// All at once, and none of them rejects: one that nobody waits for
	// would be an unhandled rejection.
	const loads = levels.map((level) =>
		level.serverLoad ? settle(level.serverLoad, ctx) : undefined,
	);

	const data: object[] = [];
	const common: object = {};
	const headers = new Map<string, string[]>();
	let status = 200;

	// Read from the outside in, up to the first level that has no data.
	let read = 0;
	for (; read < levels.length; read++) {
		const settled = await loads[read];
		let props: object = {};
		let extras: LoadedOptions<object> | undefined;

		if (settled) {
			if ("error" in settled) {
				ctx.request.reportError(settled.error);
				failure = { level: read, status: 500, data: undefined };
				break;
			}

			const { value } = settled;
			if (isReroute(value) || value instanceof RedirectOutcome) {
				reportTheRest(loads, read + 1, ctx);
				return isReroute(value) ? value : redirected(mode, value);
			}

			if (value instanceof RefusedOutcome) {
				failure = { level: read, status: value.status, data: value.data };
				break;
			}

			if (value instanceof LoadedOutcome) {
				props = value.props;
				extras = value.options;
			} else if (value !== undefined && value !== null) {
				props = value;
			}
		}

		data.push(props);
		Object.assign(common, levels[read]!.common, extras?.common);
		if (extras?.status !== undefined) status = extras.status;
		if (extras?.headers) fold(headers, extras.headers);
	}

	reportTheRest(loads, read + 1, ctx);

	if (failure) status = failure.status;
	const body = stringify(
		failure ? { data, common, failure } : { data, common },
	);
	const pairs = pairsOf(headers);

	if (mode === "data") return answer(body, status, pairs);

	// The props of a level: the common part, and the data of the level and
	// of the levels outside it.
	const propsAt = (level: number) =>
		Object.assign({}, common, ...data.slice(0, level + 1)) as object;

	let element: VNode<any>;
	if (failure) {
		let Boundary: ComponentType<BoundaryProps> = DefaultBoundary;
		for (let level = failure.level; level >= 0; level--) {
			const found = (level < layouts.length ? layouts[level] : pageModule)
				?.Boundary;
			if (found) {
				Boundary = found;
				break;
			}
		}

		element = h(Boundary, { status, data: failure.data });
	} else {
		element = h(pageModule!.default, propsAt(layouts.length));
	}

	const shown = failure
		? Math.min(failure.level, layouts.length)
		: layouts.length;
	for (let level = shown - 1; level >= 0; level--) {
		const Layout = layouts[level]!.default;
		if (Layout) element = h(Layout, propsAt(level), element);
	}

	return html(await renderDocument(ctx.request.path, element, body), {
		status,
		headers: pairs,
	});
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
	given: Readonly<Record<string, string>>,
): void {
	for (const name in given) {
		const key = name.toLowerCase();
		const values = headers.get(key);
		if (values && LIST_HEADERS.has(key)) values.push(given[name]!);
		else headers.set(key, [given[name]!]);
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

function DefaultBoundary({ status }: BoundaryProps) {
	return h(
		"main",
		null,
		h("h1", null, String(status)),
		h("p", null, status === 404 ? "Not found." : "Something went wrong."),
	);
}
