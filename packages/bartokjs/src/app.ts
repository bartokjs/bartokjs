import {
	BRINGS_META,
	compile,
	Composer,
	handlerHook,
	hooksOf,
	META,
	ON_ROUTES_RESOLVED,
	protocolOf,
	resolvedRoute,
	STRIPS_PREFIX,
	printError,
	run,
	type Awaitable,
	type Context,
	type ComposerKind,
	type CreateHandlerOptions,
	type Define,
	type Extended,
	type Given,
	type Handler,
	type Hook,
	type Kind,
	type Reroute,
	type Rewrite,
	type Plan,
	type RequirementsMet,
	type ResolvedRoute,
	type Resolved,
	type ResponseProtocol,
} from "./composer.ts";
import { RouteMatcher, type FindResult } from "./route-matcher.ts";
import { parsePattern, type PathParams } from "./route-pattern.ts";
import type { Marker } from "./declared.ts";
import type { Held, Taken } from "./takes.ts";

// How many times one request can be rewritten. More than that is a loop.
const MAX_REWRITES = 10;

/**
 * Functions that an app uses to route requests and to respond when no route
 * matches. The app itself has no code that is specific to HTTP.
 */
export interface RoutingProtocol<Typed, Serialized> {
	/** Returns the method of the context's request. */
	method(ctx: any): string;
	/** Returns the normalized path of the context's request. */
	path(ctx: any): string;
	/**
	 * Replaces the path of the context's request, for a rewrite. Throws for
	 * an invalid path.
	 */
	rewrite(ctx: any, path: string): void;
	/**
	 * Creates the response when no route matches: 404 when no route has the
	 * path, 405 when routes have the path but not the method (`allow` lists
	 * their methods), and 400 when a parameter cannot be decoded.
	 */
	createMissResponse(
		ctx: any,
		status: 400 | 404 | 405,
		allow: string[] | undefined,
	): Awaitable<Typed | Serialized>;
}

/**
 * The reason that no route matches a request, as `onNoRoute` receives it:
 *
 * - 404: no route has the path.
 * - 405: routes have the path, but none of them for the method. `allow`
 *   lists the routes' methods.
 * - 400: a route has the path, but a parameter in it cannot be decoded.
 */
export type NoRoute =
	| { readonly status: 404 }
	| { readonly status: 405; readonly allow: readonly string[] }
	| { readonly status: 400 };

/** One route, as an app's type records it. */
export interface RouteDef<
	Method extends string,
	Pattern extends string,
	R,
	Takes = {},
> {
	method: Method;
	pattern: Pattern;
	/** Every typed response that the route can return. */
	response: R;
	/**
	 * The input that the route takes in addition to its pattern's
	 * parameters: `body` when a body parser of its chain declares the
	 * request body, `query` when a schema is given for the query, and
	 * nothing otherwise.
	 */
	takes: Takes;
}

/** The kind of an app, whose methods return an app. */
export interface AppKind<
	Typed,
	Serialized,
	Routes,
	IsPlugin extends boolean,
	E extends Kind,
> extends Kind {
	type: App<
		this["requires"],
		this["provides"],
		Typed,
		Serialized,
		this["produced"],
		Routes,
		IsPlugin,
		E
	>;
	resolved: Resolved<E, this["context"], this["added"]>;
}

// The routes of an app that is used, as they are inside the app that uses
// it: its hooks so far can answer first, with what they produce.
type Under<E extends Kind, Ctx, Routes, Produced> =
	Routes extends RouteDef<infer M, infer P, infer R, infer T>
		? RouteDef<M, P, Resolved<E, Ctx, R> | Produced, T>
		: never;

// A pattern under a prefix. The prefix `/` adds nothing, and the pattern
// `/` under a prefix is the prefix itself: a pattern does not end in a slash.
type Join<Prefix extends string, Pattern extends string> = Prefix extends "/"
	? Pattern
	: Pattern extends "/"
		? Prefix
		: `${Prefix}${Pattern}`;

// The routes of what is used under a prefix.
type Prefixed<Prefix extends string, Routes> =
	Routes extends RouteDef<infer M, infer P, infer R, infer T>
		? RouteDef<M, Join<Prefix, P>, R, T>
		: never;

// Every typed response that the routes can give.
type ResponsesOf<Routes> =
	Routes extends RouteDef<any, any, infer R, any> ? R : never;

// Intersected with the type of what is used under a prefix. A plugin cannot
// have the property below, so the error message carries its name.
type AppUnderPrefix<IsPlugin> = IsPlugin extends true
	? {
			"Only an app can be used under a prefix: a plugin's hooks apply to the routes after it, whatever their paths": never;
		}
	: unknown;

// A chain that can be given to one route: hooks only. An app or a plugin has
// routes of its own, which would be lost there.
type RoutePlugin<Typed, Serialized> = Composer<
	any,
	any,
	Typed,
	Serialized,
	any,
	any
> & { route?: never };

// What a chain provides for a route: the parameters of its pattern, and
// the route itself.
type InRoute<Provides, Params> = Define<
	Define<Provides, "params", Params>,
	"route",
	ResolvedRoute
>;

// What a chain provides after the plugins of a route. As everywhere, a key
// that comes later replaces the one before it.
type After<Provides, Plugins> = Plugins extends readonly [
	Composer<any, infer P, any, any, any, any>,
	...infer Rest,
]
	? After<Omit<Provides, keyof P> & P, Rest>
	: Provides;

// The typed responses that the plugins of a route can give, each resolved
// against the context at its place.
type ProducedByPlugins<
	E extends Kind,
	Requires,
	Provides,
	Plugins,
> = Plugins extends readonly [
	Composer<any, infer P, any, any, infer Added, any>,
	...infer Rest,
]
	? | Resolved<E, Context<Requires, Provides>, Added>
		| ProducedByPlugins<E, Requires, Omit<Provides, keyof P> & P, Rest>
	: never;

// Every typed response of a route: what the chain's hooks can give, what
// the route's plugins can give, and what the handler returns. A handler
// declares nothing: a function that declares (`responses(map, fn)`) writes
// its declaration where it is given to a hook, and one that a handler calls
// was given to nothing, so its marker is not the route's.
type RouteResponses<
	E extends Kind,
	Requires,
	Provides,
	Typed,
	Produced,
	Pattern extends string,
	Plugins,
	H,
> =
	| Produced
	| ProducedByPlugins<
			E,
			Requires,
			InRoute<Provides, PathParams<Pattern>>,
			Plugins
	  >
	| Resolved<
			E,
			Context<Requires, After<InRoute<Provides, PathParams<Pattern>>, Plugins>>,
			Exclude<Extract<Awaited<H>, Typed>, Marker>
	  >;

// What a route takes: what the context that its handler sees says about it.
type RouteTakes<Requires, Provides, Pattern extends string, Plugins> = Taken<
	Requires,
	After<InRoute<Provides, PathParams<Pattern>>, Plugins>
>;

// What the first plugin whose requirements are not met requires, or `never`
// when every plugin finds what it needs in the context at its place.
type Unmet<Requires, Provides, Plugins> = Plugins extends readonly [
	Composer<infer R, infer P, any, any, any, any>,
	...infer Rest,
]
	? Context<Requires, Provides> extends R
		? Unmet<Requires, Omit<Provides, keyof P> & P, Rest>
		: R
	: never;

// The handler of a route: it sees the chain's context, the parameters of
// the pattern, and what the route's plugins add.
//
// The check of the plugins' requirements is intersected with the function,
// as `RequirementsMet` is in `use`: when it fails, no function has the
// property below, and the error names what is missing. The function type
// itself must not be inside a conditional type, or the type of what the
// handler returns is no longer inferred exactly (a status would be `number`).
type RouteHandler<Requires, Provides, Pattern extends string, Plugins, H> = ((
	ctx: Context<
		Requires,
		After<InRoute<Provides, PathParams<Pattern>>, Plugins>
	>,
) => H) &
	([Unmet<Requires, InRoute<Provides, PathParams<Pattern>>, Plugins>] extends [
		never,
	]
		? unknown
		: {
				"A plugin of this route requires what the context does not have": Unmet<
					Requires,
					InRoute<Provides, PathParams<Pattern>>,
					Plugins
				>;
			});

// The parameters of a pattern that is put together when the hook runs are
// not known, so they are whatever is asked for.
type AddedParams<Pattern extends string> = string extends Pattern
	? Record<string, string>
	: PathParams<Pattern>;

// As `RouteHandler`, for a context that has its parameters already.
type AddedHandler<Requires, Provides, Plugins, H> = ((
	ctx: Context<Requires, After<Provides, Plugins>>,
) => H) &
	([Unmet<Requires, Provides, Plugins>] extends [never]
		? unknown
		: {
				"A plugin of this route requires what the context does not have": Unmet<
					Requires,
					Provides,
					Plugins
				>;
			});

// A method as a request says it: a token of HTTP, in capitals. Methods are
// told by case and every runtime gives them in capitals, so a route for
// `get` is one for `GET` misspelt: no request reaches it, and it makes a
// 405 with `allow: get` of every request to its path. Empty is every method.
const METHOD = /^[!#$%&'*+\-.^_`|~0-9A-Z]*$/;

function checkMethod(method: string, pattern: string): void {
	if (METHOD.test(method)) return;

	const capitals = method.toUpperCase();
	throw new TypeError(
		METHOD.test(capitals)
			? `Route ${method} ${pattern}: HTTP methods are case-sensitive: use "${capitals}"`
			: `Route ${JSON.stringify(method)} ${pattern}: not a valid HTTP method`,
	);
}

/** Options of `alias()`, for the alias of a route. */
export interface AliasOptions<Chain> {
	/**
	 * Values of path parameters, the same for every request, by name. They
	 * are set before any hook runs. A value is what the parameter would be
	 * for a request, decoded.
	 */
	params?: Readonly<Record<string, string>>;
	/**
	 * The method that the alias matches, or the empty string for every
	 * method. By default, the route's own. `ctx.request.method` is the
	 * method that the client sent.
	 */
	method?: string;
	/**
	 * The alias's prefix (`ctx.route.prefix`), which must be the start of its
	 * pattern. By default, what precedes the end that the alias's pattern has
	 * in common with the route's, or the route's own prefix when the alias is
	 * under it too. The prefix is `/` when neither applies.
	 */
	prefix?: string;
	/**
	 * Chain for the alias alone. Its hooks run at the hook's position, and
	 * the meta that it sets replaces the route's own. It can define `params`,
	 * for a parameter whose value depends on the request.
	 */
	use?: Chain;
}

/** The object that an `onRoutesResolved` hook receives. */
export interface ResolvedRoutes<Requires, Provides, Typed, Serialized> {
	/** The routes that come after the hook's position. */
	readonly routes: readonly ResolvedRoute[];
	/**
	 * The prefix of the hook's position: `/`, or the prefix that the group or
	 * the app that the hook was added in was put under.
	 */
	readonly prefix: string;
	/**
	 * Adds a route, as `route` does on an app, with chains for the route
	 * before its handler, if it has any. The route behaves as if it had been
	 * added at the hook's position. The hooks before that position apply to
	 * it, and the hooks after it do not. The pattern is used as it is,
	 * without the prefix.
	 *
	 * The route comes after every route that was written out, so a route
	 * that was written out for the same requests is tried first. The added
	 * route is not in the app's type. Throws for an app or a plugin in place
	 * of a chain. Can only be called while the hook runs.
	 */
	readonly add: <
		Pattern extends string,
		Plugins extends readonly RoutePlugin<Typed, Serialized>[],
		H extends Awaitable<Typed | Serialized | Reroute>,
	>(
		method: string,
		pattern: Pattern,
		...args: [
			...plugins: Plugins,
			handler: AddedHandler<
				Requires,
				InRoute<Provides, AddedParams<Pattern>>,
				Plugins,
				H
			>,
		]
	) => void;
	/**
	 * Uses a chain for one of the routes, as if it had been used at the
	 * hook's position, for that route only. The chain's hooks run after the
	 * hooks before that position, and before the hooks after it. This is how
	 * a hook gives a request what it computed for the request's route when
	 * the handler was created, as meta that the chain sets or through a hook
	 * of the chain.
	 *
	 * Only that route pays for it. The route's type does not change, so the
	 * keys that the chain defines are missing from the type of the handler's
	 * context. Throws for an app or a plugin in place of a chain, as `add`
	 * does. Can only be called while the hook runs, and with a route that the
	 * hook received.
	 */
	readonly use: <R extends object>(
		route: ResolvedRoute,
		chain: RoutePlugin<Typed, Serialized> &
			Composer<R, any, Typed, Serialized, any, any> &
			RequirementsMet<
				Context<Requires, InRoute<Provides, Record<string, string>>>,
				R
			>,
	) => void;
	/**
	 * Adds one of the routes again, under another pattern: an alias. A
	 * request for the alias goes through the same hooks and the same handler
	 * as one for the route, with the same meta. The route is copied as the
	 * hook received it, without the chains that the hook used for it.
	 *
	 * ```ts
	 * alias(route, "/es/productos/{id}", { params: { lang: "es" } });
	 * ```
	 *
	 * The route's parameters must be in the alias's pattern, in `params`, or
	 * in what the chain of `use` defines. The alias's own pattern is
	 * `ctx.route.pattern`, and the route's is `ctx.route.aliasOf`. The
	 * request's path is not changed.
	 *
	 * As a route that `add` adds, the alias comes after every route that was
	 * written out, its pattern is used as it is, and it is not in the app's
	 * type. Throws for a missing parameter, for an app or a plugin in place
	 * of a chain, and for a route of `mount()` or `proxy()` when the alias's
	 * prefix is not known. Can only be called while the hook runs, and with a
	 * route that the hook received.
	 */
	readonly alias: <R extends object>(
		route: ResolvedRoute,
		pattern: string,
		options?: AliasOptions<
			RoutePlugin<Typed, Serialized> &
				Composer<R, any, Typed, Serialized, any, any> &
				RequirementsMet<
					Context<Requires, InRoute<Provides, Record<string, string>>>,
					R
				>
		>,
	) => void;
	/**
	 * Returns the route that a request with this method and this path goes
	 * to first, or `undefined` when no route has the path for the method.
	 * Meant to be called while a request is handled, by what the hook leaves
	 * behind: a handler that it adds, or a chain that it uses. Throws while
	 * the hook runs, because not all routes are there yet.
	 *
	 * The path is a request's path, as in `ctx.request.path`. `find`
	 * searches every route of the handler, not only the routes that the hook
	 * received. A `HEAD` finds the `GET` route of a path that has no route
	 * for `HEAD`. A route that would decline the request with `NO_MATCH` is
	 * still the route that is found. The route is the object that such a
	 * request has as `ctx.route`, so a meta entry can read it.
	 */
	readonly find: (method: string, path: string) => ResolvedRoute | undefined;
}

// The method for one HTTP method. A shared type and not a method of the
// class for each, so that the class's type stays small when it is printed.
type RouteMethod<
	Method extends string,
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced,
	Routes,
	IsPlugin extends boolean,
	E extends Kind,
> = <
	Pattern extends string,
	Plugins extends readonly RoutePlugin<Typed, Serialized>[],
	H extends Awaitable<
		Held<
			After<InRoute<Provides, PathParams<Pattern>>, Plugins>,
			Reroute,
			Typed | Serialized | Reroute
		>
	>,
>(
	pattern: Pattern,
	...args: [
		...plugins: Plugins,
		handler: RouteHandler<Requires, Provides, Pattern, Plugins, H>,
	]
) => App<
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced,
	| Routes
	| RouteDef<
			Method,
			Pattern,
			RouteResponses<
				E,
				Requires,
				Provides,
				Typed,
				Produced,
				Pattern,
				Plugins,
				H
			>,
			RouteTakes<Requires, Provides, Pattern, Plugins>
	  >,
	IsPlugin,
	E
>;

export interface AppHandlerOptions<
	Requires,
> extends CreateHandlerOptions<Requires> {
	/**
	 * Turns the matcher into a faster function. Pass `compileRouteMatcher`
	 * where code can be generated from strings. Where it cannot, pass the
	 * export of a module that `writeRouteMatcher` wrote when the program was
	 * built. Without this option, routes are matched by walking a tree,
	 * which works on every platform.
	 */
	compileMatcher?: <T>(
		matcher: RouteMatcher<T>,
	) => (method: string, path: string) => FindResult<T>;

	/**
	 * Rejects a second route with the same method and pattern: creating the
	 * handler throws.
	 *
	 * By default, the second route is kept. It responds when the first route
	 * declines with `NO_MATCH`, and never when the first route cannot
	 * decline. An app without declining routes can enable this option to
	 * detect a route that was added twice by mistake.
	 */
	rejectDuplicateRoutes?: boolean;
}

// What `useGroup` is given: it gets an app that starts with the chain's
// hooks and context, and gives it back with routes.
type GroupBuilder<
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced,
	E extends Kind,
	GroupRoutes,
> = (
	group: App<Requires, Provides, Typed, Serialized, Produced, never, false, E>,
) => App<any, any, Typed, Serialized, any, GroupRoutes, boolean, any>;

// A prefix is a pattern of literal text: whole segments, no parameters.
// Gives it back in canonical form, as request paths are.
function checkPrefix(prefix: string): string {
	const parsed = parsePattern(prefix);
	if (parsed.names.length > 0) {
		throw new TypeError(
			`Invalid prefix "${prefix}": a prefix cannot have parameters`,
		);
	}
	return parsed.parts.join("");
}

// Whether a path is under a prefix, in whole segments.
function isUnder(prefix: string, path: string): boolean {
	return (
		prefix === "/" ||
		path === prefix ||
		(path.startsWith(prefix) && path.charCodeAt(prefix.length) === 47) /* / */
	);
}

// See the type `Join`. Both are in canonical form already.
function joinPattern(prefix: string, pattern: string): string {
	if (prefix === "/") return pattern;
	return pattern === "/" ? prefix : prefix + pattern;
}

// The prefix of a route's alias: the one that was given, or the one that the
// two patterns say. Nothing when they say none.
function aliasPrefix(
	route: RouteRecord,
	pattern: string,
	given: string | undefined,
): string | undefined {
	const { parts } = parsePattern(pattern);
	const start = typeof parts[0] === "string" ? parts[0] : "";
	// In whole segments: `/a{id}` is not under `/a`, and `/a{+rest}` is.
	const has = (prefix: string) =>
		start === prefix ? parts.length === 1 : isUnder(prefix, start);

	if (given !== undefined) {
		const prefix = checkPrefix(given);
		if (prefix !== "/" && !has(prefix)) {
			throw new TypeError(
				`Alias ${pattern}: the prefix "${given}" must be the start of the pattern`,
			);
		}
		return prefix;
	}

	const prefix = route.prefix ?? "/";
	if (prefix === "/") return prefix;

	const tail = route.pattern.slice(prefix.length);
	if (pattern.endsWith(tail)) {
		const head = pattern.slice(0, pattern.length - tail.length);
		if (head === "") return "/";
		if (!head.includes("{")) return checkPrefix(head);
	}

	return has(prefix) ? prefix : undefined;
}

// Hooks as they are in a new place under a prefix. A route hook stands for
// the place where it was added, so each one from `from` on is replaced by
// one for the new place; `placed` has the ones that were made already, so
// that every route of the place gets the same one.
function place(
	hooks: Hook[],
	prefix: string,
	placed: Map<Hook, Hook>,
	from = 0,
): Hook[] {
	return hooks.map((hook, index) => {
		if (hook.type !== ON_ROUTES_RESOLVED || index < from) return hook;
		let there = placed.get(hook);
		if (!there) {
			there = { ...hook, key: joinPattern(prefix, hook.key) };
			placed.set(hook, there);
		}
		return there;
	});
}

// A route as it is kept: the hooks that apply to it, with its handler last.
interface RouteRecord {
	method: string;
	pattern: string;
	hooks: Hook[];
	// What it was put under, when it is not `/`.
	prefix?: string;
	// Whether a route hook added it.
	generated?: boolean;
	// For an alias: the pattern of the route that was written out, and the
	// parameters that every request has, which its first hook sets.
	aliasOf?: string;
	params?: Readonly<Record<string, string>>;
}

// What `onNoRoute` was given, as it is kept: where it answers (`/` is
// everywhere), and the hooks that apply to it.
interface NoRouteRecord {
	prefix: string;
	hooks: Hook[];
	handler: (miss: NoRoute, ctx: any) => unknown;
}

// Where a route hook of something that was used stands: the hook as it is
// in that place, and the hooks before it. A hook is found through the
// routes after it; this is for the one that has none.
interface HookPlace {
	hook: Hook;
	before: Hook[];
}

const NOT_FOUND: NoRoute = Object.freeze({ status: 404 });
const BAD_PARAMETER: NoRoute = Object.freeze({ status: 400 });

/**
 * The part of an app or a plugin that `use()` reads: the type of one
 * property, `~app`.
 *
 * The overloads of `use()` for an app come before the overload for a
 * chain. If their parameter were an `App`, the type checker would infer its
 * type arguments from a chain by comparing the members of both. That costs
 * thousands of instantiations for every `use()` of a chain, and several
 * times as many for a chain whose type is written with an alias
 * (`Chain<…>`), because a reference through an alias counts as another
 * type for the checker's depth limit. A chain has no `~app`, so the checker
 * has no members to compare.
 */
export interface UsedApp<
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced,
	Routes,
	IsPlugin,
> {
	requires: Requires;
	provides: Provides;
	typed: Typed;
	serialized: Serialized;
	routes: Routes;
	isPlugin: IsPlugin;
	// A method, whose parameter is compared both ways: an app is no more
	// particular about what it has produced than it was without this.
	produced(produced: Produced): void;
}

/**
 * A chain of hooks that also has routes.
 *
 * It comes in two kinds, which differ only in what happens when another app
 * uses them:
 *
 * - A **plugin** behaves as if its calls were written in that place: its
 *   routes are added, and its hooks keep applying to what follows.
 * - An **app** adds its routes and nothing else. Its hooks only apply to its
 *   own routes.
 *
 * In both cases, the hooks that the using app had before the `use` apply to
 * the added routes. Hooks only apply forward: a hook that is added after a
 * route does not apply to it.
 */
export class App<
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced = never,
	// The routes so far, as a union of `RouteDef`
	Routes = never,
	IsPlugin extends boolean = false,
	// How the responses that a step adds are resolved; see `Resolved`
	E extends Kind = ComposerKind<Typed, Serialized>,
> extends Composer<
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced,
	AppKind<Typed, Serialized, Routes, IsPlugin, E>
> {
	constructor(
		protocol: ResponseProtocol<Typed, Serialized>,
		routing: RoutingProtocol<Typed, Serialized>,
		isPlugin: IsPlugin,
	) {
		super(protocol);
		this.#routing = routing;
		this.#isPlugin = isPlugin;
	}

	/** Type only, never set: the routes. Read it with `RoutesOf`. */
	declare readonly "~routes"?: [Routes];
	/** Type only, never set: whether this is a plugin or an app. */
	declare readonly "~isPlugin"?: IsPlugin;
	/** Type only, never set: the part of an app that `use()` reads. */
	declare readonly "~app": UsedApp<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin
	>;

	/**
	 * Adds a route for any method. An empty method matches every method. A
	 * method must be written as it is in a request, in capitals. `"get"`
	 * throws, and so does a string that is not a valid HTTP method. The
	 * handler's context has the pattern's parameters as `params`.
	 *
	 * A `GET` route also answers a `HEAD` request, unless the path has a
	 * `HEAD` route. The handler runs as for a `GET`, with `ctx.request.method`
	 * set to `HEAD`, and the response is sent without its body.
	 *
	 * Chains of hooks can go between the pattern and the handler. They apply
	 * to this route only, in the order given, after the chain's hooks:
	 * `post("/users", parseJson(), auth, handler)`.
	 */
	route<
		Method extends string,
		Pattern extends string,
		Plugins extends readonly RoutePlugin<Typed, Serialized>[],
		H extends Awaitable<
			Held<
				After<InRoute<Provides, PathParams<Pattern>>, Plugins>,
				Reroute,
				Typed | Serialized | Reroute
			>
		>,
	>(
		method: Method,
		pattern: Pattern,
		...args: [
			...plugins: Plugins,
			handler: RouteHandler<Requires, Provides, Pattern, Plugins, H>,
		]
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		| Routes
		| RouteDef<
				Method,
				Pattern,
				RouteResponses<
					E,
					Requires,
					Provides,
					Typed,
					Produced,
					Pattern,
					Plugins,
					H
				>,
				RouteTakes<Requires, Provides, Pattern, Plugins>
		  >,
		IsPlugin,
		E
	> {
		// A malformed pattern is reported here, where it was written.
		checkMethod(method, pattern);
		parsePattern(pattern);

		const handler = args[args.length - 1] as (ctx: any) => unknown;
		const hooks = hooksOf(this).slice();
		for (let i = 0; i < args.length - 1; i++) {
			const plugin = args[i] as Composer<any, any, any, any, any, any>;
			if (plugin instanceof App) {
				throw new TypeError(
					`Route ${method} ${pattern}: a chain that is passed to a route cannot have routes of its own`,
				);
			}
			hooks.push(...hooksOf(plugin));
		}
		if ((handler as { [BRINGS_META]?: unknown })[BRINGS_META] !== undefined) {
			throw new TypeError(
				`Route ${method} ${pattern}: a function that declares its responses or its errors cannot be the handler. Declare them before it, with schema({ response }), responses() or failsWith()`,
			);
		}
		hooks.push(handlerHook(handler));

		this.#routes.push({ method, pattern, hooks });
		return this as any;
	}

	declare get: RouteMethod<
		"GET",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;
	declare post: RouteMethod<
		"POST",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;
	declare put: RouteMethod<
		"PUT",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;
	declare patch: RouteMethod<
		"PATCH",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;
	declare delete: RouteMethod<
		"DELETE",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;
	/**
	 * Adds a route for `HEAD`. Rarely needed, because a `GET` route also
	 * answers a `HEAD` request, with the same headers and without the body,
	 * unless the path has its own `HEAD` route.
	 */
	declare head: RouteMethod<
		"HEAD",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;
	declare options: RouteMethod<
		"OPTIONS",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;
	/**
	 * Adds a route for every method: `all("/proxy{+rest}", handler)`. The
	 * same as `route("", ...)`.
	 */
	declare all: RouteMethod<
		"",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	>;

	/**
	 * Uses another chain, as it is at this moment.
	 *
	 * - An app adds its routes. Its hooks only apply to its own routes.
	 * - A plugin adds its routes, and its hooks keep applying in this chain.
	 * - A chain without routes adds its hooks.
	 *
	 * With a prefix, the added routes are put under the prefix.
	 * `use("/api", users)` turns the route `/users/{id}` of `users` into
	 * `/api/users/{id}`, and its route `/` into `/api`. A prefix must be
	 * literal text in whole segments, without a trailing slash. A prefix
	 * requires an app. Hooks have no paths: those of a plugin and of a chain
	 * apply to the routes after them, whatever the paths of those routes, so
	 * a plugin or a chain under a prefix is a type error, and throws.
	 *
	 * A function is a middleware, which wraps what follows: see `use` of a
	 * chain. It runs where a hook in its position would run. That means for
	 * requests to the routes after it, and for a request that matches no
	 * route only when an `onNoRoute` comes after it.
	 */
	// One signature for a middleware and for a chain that is created in the
	// call itself, whose own context is not written (`rateLimit({ … })`):
	// such a chain is given this context, so that its callbacks have it. A
	// call inside this one is resolved against the first signature and
	// stays so, which is why the two cannot be two signatures: one of
	// them would be typed by the other's parameter. The chain's context is
	// read from `this`, through two members that are of the types alone:
	// named in the parameter by the class's own parameters, it would make
	// an app with a narrower context no app with a wider one. A chain's
	// own `use()` has none of this: every chain that is a route's argument
	// is compared with the route's parameter, and each route would cost
	// the type checker 2 percent more (measured on 2026-12-27).
	override use<
		R extends Awaitable<Typed | Serialized> = never,
		Here = never,
		Added = never,
		P extends object = never,
		OP extends Typed = never,
	>(
		this: {
			readonly "~requires"?: (requires: Here) => void;
			readonly "~provides"?: [Added];
		},
		other:
			| ((
					ctx: Context<Requires, Provides>,
					next: () => Awaitable<Given<Serialized>>,
					current: () => Context<Requires, Provides>,
			  ) => R)
			| (Composer<Context<Here, Added>, P, Typed, Serialized, OP, any> & {
					readonly "~app"?: never;
			  }),
	): App<
		Requires,
		[P] extends [never] ? Provides : Extended<Provides, P>,
		Typed,
		Serialized,
		| Produced
		| Resolved<E, Context<Requires, Provides>, Extract<Awaited<R>, Typed> | OP>,
		Routes,
		IsPlugin,
		E
	>;
	override use<R extends object, P extends object, OP extends Typed, OR>(
		other: {
			readonly "~app": UsedApp<R, P, Typed, Serialized, OP, OR, false>;
		} & RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes | Under<E, Context<Requires, Provides>, OR, Produced>,
		IsPlugin,
		E
	>;
	override use<R extends object, P extends object, OP extends Typed, OR>(
		other: {
			readonly "~app": UsedApp<R, P, Typed, Serialized, OP, OR, true>;
		} & RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Extended<Provides, P>,
		Typed,
		Serialized,
		Produced | Resolved<E, Context<Requires, Provides>, OP>,
		Routes | Under<E, Context<Requires, Provides>, OR, Produced>,
		IsPlugin,
		E
	>;
	override use<R extends object, P extends object, OP extends Typed>(
		other: Composer<R, P, Typed, Serialized, OP, any> &
			RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Extended<Provides, P>,
		Typed,
		Serialized,
		Produced | Resolved<E, Context<Requires, Provides>, OP>,
		Routes,
		IsPlugin,
		E
	>;
	override use<
		Prefix extends string,
		R extends object,
		P extends object,
		OP extends Typed,
		OR,
		OtherIsPlugin extends boolean,
	>(
		prefix: Prefix,
		other: {
			readonly "~app": UsedApp<R, P, Typed, Serialized, OP, OR, OtherIsPlugin>;
		} & RequirementsMet<Context<Requires, Provides>, R> &
			AppUnderPrefix<OtherIsPlugin>,
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		| Routes
		| Under<E, Context<Requires, Provides>, Prefixed<Prefix, OR>, Produced>,
		IsPlugin,
		E
	>;
	override use(
		prefixOrOther:
			| string
			| Composer<any, any, Typed, Serialized, any, any>
			| { readonly "~app": unknown }
			| ((...args: any[]) => unknown),
		maybeOther?:
			| Composer<any, any, Typed, Serialized, any, any>
			| { readonly "~app": unknown },
	): any {
		if (typeof prefixOrOther === "function") {
			return super.use(prefixOrOther as any);
		}
		const prefixed = typeof prefixOrOther === "string";
		// What has `~app` in its type is an app: see `UsedApp`.
		const other = (prefixed ? maybeOther : prefixOrOther) as Composer<
			any,
			any,
			Typed,
			Serialized,
			any,
			any
		>;
		let prefix = "/";
		if (prefixed) {
			prefix = checkPrefix(prefixOrOther);
			if (!(other instanceof App)) {
				throw new TypeError(
					`Only an app can be used under the prefix "${prefixOrOther}": a chain and a middleware have no routes`,
				);
			}
			if (other.#isPlugin) {
				throw new TypeError(
					`Only an app can be used under the prefix "${prefixOrOther}": a plugin's hooks apply to the routes after it, whatever their paths. Use the plugin without a prefix`,
				);
			}
		}

		if (!(other instanceof App)) return super.use(other as any);

		// Its routes would be added to the routes that are being read, and
		// so without end.
		if (other === this) {
			throw new TypeError(
				"An app cannot be used in itself: use a copy of it (fork())",
			);
		}

		// The routes come under the hooks that this chain has so far.
		const hooks = hooksOf(this);
		const before = hooks.slice();
		const placed = new Map<Hook, Hook>();
		for (const route of (other as App<any, any, any, any>).#routes) {
			this.#routes.push({
				method: route.method,
				pattern: joinPattern(prefix, route.pattern),
				prefix: joinPattern(prefix, route.prefix ?? "/"),
				hooks: [...before, ...place(route.hooks, prefix, placed)],
			});
		}
		// What it answers when no route does, it answers in its place.
		for (const record of (other as App<any, any, any, any>).#noRoutes) {
			this.#noRoutes.push({
				prefix: joinPattern(prefix, record.prefix),
				hooks: [...before, ...record.hooks],
				handler: record.handler,
			});
		}
		for (const record of (
			other as App<any, any, any, any>
		).#routeHookPlaces()) {
			this.#hookPlaces.push({
				hook: place([record.hook], prefix, placed)[0]!,
				before: [...before, ...place(record.before, prefix, placed)],
			});
		}
		if (other.#isPlugin) hooks.push(...place(hooksOf(other), prefix, placed));
		return this;
	}

	// Where this chain has route hooks: in its own hooks, and in what it
	// used. A plugin's are found both ways, as the same hooks.
	#routeHookPlaces(from = 0): HookPlace[] {
		const hooks = hooksOf(this);
		const found = this.#hookPlaces.slice();
		for (let index = from; index < hooks.length; index++) {
			const hook = hooks[index]!;
			if (hook.type === ON_ROUTES_RESOLVED) {
				found.push({ hook, before: hooks.slice(0, index) });
			}
		}
		return found;
	}

	/**
	 * Adds routes with their own hooks, written in place. The callback
	 * receives an app that starts with this chain's hooks. The routes that
	 * the callback adds become routes of this chain, and the hooks that it
	 * adds only apply to those routes.
	 *
	 * With a prefix, the group's routes are put under the prefix, as with
	 * `use`. In `useGroup("/admin", (admin) => admin.get("/users", ...))`,
	 * the route is `/admin/users`.
	 */
	useGroup<GroupRoutes>(
		build: GroupBuilder<
			Requires,
			Provides,
			Typed,
			Serialized,
			Produced,
			E,
			GroupRoutes
		>,
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes | GroupRoutes,
		IsPlugin,
		E
	>;
	useGroup<Prefix extends string, GroupRoutes>(
		prefix: Prefix,
		build: GroupBuilder<
			Requires,
			Provides,
			Typed,
			Serialized,
			Produced,
			E,
			GroupRoutes
		>,
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes | Prefixed<Prefix, GroupRoutes>,
		IsPlugin,
		E
	>;
	useGroup(
		prefixOrBuild: string | ((group: any) => any),
		maybeBuild?: (group: any) => any,
	): any {
		const build = (
			typeof prefixOrBuild === "string" ? maybeBuild : prefixOrBuild
		) as (group: any) => App<any, any, any, any>;
		const prefix =
			typeof prefixOrBuild === "string" ? checkPrefix(prefixOrBuild) : "/";

		const group = new App<any, any, Typed, Serialized>(
			protocolOf(this),
			this.#routing,
			false,
		);
		const outer = hooksOf(this).length;
		hooksOf(group).push(...hooksOf(this));
		// What it has already has this chain's hooks in front.
		const built = build(group);
		const placed = new Map<Hook, Hook>();
		for (const route of built.#routes) {
			this.#routes.push({
				...route,
				pattern: joinPattern(prefix, route.pattern),
				prefix: joinPattern(prefix, route.prefix ?? "/"),
				// A route hook of the group is under the group's prefix.
				hooks:
					prefix === "/"
						? route.hooks
						: place(route.hooks, prefix, placed, outer),
			});
		}
		for (const record of built.#noRoutes) {
			this.#noRoutes.push({
				...record,
				prefix: joinPattern(prefix, record.prefix),
			});
		}
		// The hooks before the group are this chain's own.
		for (const record of built.#routeHookPlaces(outer)) {
			this.#hookPlaces.push(
				prefix === "/"
					? record
					: {
							hook: place([record.hook], prefix, placed)[0]!,
							before: place(record.before, prefix, placed, outer),
						},
			);
		}
		return this;
	}

	/**
	 * Runs once when the handler is created, with the routes that come after
	 * it, which are the routes that a `beforeHandler` in the same position
	 * would run for. In an app, the hook receives the routes that were added
	 * after it. In a group, or in an app that is used in another app, it
	 * receives only routes of that group or app. In a plugin, it receives the
	 * routes after the place where the plugin is used.
	 *
	 * The hook receives one object, `ResolvedRoutes`, with `routes` (each with
	 * its method and its pattern), `add`, which adds routes, `alias`, which
	 * adds one of the routes under another pattern, and `prefix`, the prefix
	 * of the hook's position. A meta entry reads its value for a route
	 * with `entry.get(route)`. The hook does not receive the routes that it
	 * adds. The hooks that were added before it receive them, because the
	 * hook that was added last runs first.
	 *
	 * The hook must be synchronous, because the handler is created at once.
	 * `createHandler()` throws an error that the hook throws. A hook with no
	 * routes after it also runs, and receives no routes.
	 *
	 * Only an app and a plugin have this hook. A chain from `chain()` has no
	 * routes, and can be used where there are none: for a single route, or
	 * with a handler of its own.
	 */
	onRoutesResolved(
		fn: (
			resolved: ResolvedRoutes<Requires, Provides, Typed, Serialized>,
		) => void,
	): this {
		hooksOf(this).push({
			type: ON_ROUTES_RESOLVED,
			fn,
			key: "/",
			value: undefined,
		});
		return this;
	}

	/**
	 * Handles the requests that no route matches: a path that no route has
	 * (404), a method that the path's routes do not have (405), and a
	 * parameter that cannot be decoded (400). The handler receives the
	 * status, and for a 405 the path's methods:
	 *
	 * ```ts
	 * app.onNoRoute((miss, ctx) =>
	 * 	miss.status === 405
	 * 		? json({ allowed: miss.allow }, { status: 405 })
	 * 		: json({ nothing: ctx.request.path }, { status: 404 }),
	 * );
	 * ```
	 *
	 * Without `onNoRoute`, such a request gets an empty response with that
	 * status, and no hook runs for it. With `onNoRoute`, the handler runs
	 * inside the hooks that the chain has at this point, as a route that is
	 * added here would. When the handler returns nothing, the request gets
	 * the empty response. `onNoRoute()` without a handler does the same, and
	 * only applies the hooks.
	 *
	 * It handles the requests for its app's paths. An app that is used under
	 * a prefix handles the paths under that prefix. When several apply to a
	 * path, the one with the longest prefix handles the request. Creating
	 * the handler throws if `onNoRoute` was called twice for one prefix.
	 */
	onNoRoute<H extends Awaitable<Typed | Serialized | Rewrite | void>>(
		handler?: (miss: NoRoute, ctx: Context<Requires, Provides>) => H,
	): this {
		this.#noRoutes.push({
			prefix: "/",
			hooks: hooksOf(this).slice(),
			handler: handler ?? (() => undefined),
		});
		return this;
	}

	/** Returns an independent copy of this chain, with its routes. */
	override fork(): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin,
		E
	> {
		const copy = new App<
			Requires,
			Provides,
			Typed,
			Serialized,
			Produced,
			Routes,
			IsPlugin,
			E
		>(protocolOf(this), this.#routing, this.#isPlugin);
		hooksOf(copy).push(...hooksOf(this));
		copy.#routes = this.#routes.slice();
		copy.#noRoutes = this.#noRoutes.slice();
		copy.#hookPlaces = this.#hookPlaces.slice();
		return copy;
	}

	/**
	 * Creates the function that an adapter calls, which finds the route for a
	 * request and runs it inside its hooks.
	 *
	 * A request that no route matches gets an empty 404, 405, or 400, and no
	 * hook runs for it, unless `onNoRoute` handles it.
	 *
	 * Unlike a chain, an app takes no handler here, because its routes are
	 * its handlers.
	 */
	override createHandler(
		options?: AppHandlerOptions<Requires>,
	): Handler<Requires, Serialized, Extract<ResponsesOf<Routes>, Typed>>;
	/**
	 * Throws: an app's `createHandler` does not take a handler. Add routes,
	 * and `onNoRoute` for the requests that no route matches. (The signature
	 * exists so that an app can still be used where a chain is expected.)
	 */
	override createHandler(
		handler: never,
		options?: AppHandlerOptions<Requires>,
	): never;
	override createHandler(
		options: AppHandlerOptions<Requires> | ((ctx: any) => unknown) = {},
	): Handler<Requires, Serialized, any> {
		if (typeof options === "function") {
			throw new TypeError(
				"An app's createHandler() does not accept a handler: add routes, and use onNoRoute() for requests that match no route",
			);
		}

		const protocol = protocolOf(this);
		const routing = this.#routing;
		// As they are now: a later change to the chain does not reach the
		// handler.
		const routes = this.#routes.slice();
		// The longest prefix first, so that the first that fits is the one.
		const noRoutes = this.#noRoutes
			.slice()
			.sort((a, b) => b.prefix.length - a.prefix.length);
		// Not by its neighbour in that order: another prefix of the same
		// length can stand between two that are the same.
		const seen = new Set<string>();
		for (const { prefix } of noRoutes) {
			if (seen.has(prefix)) {
				throw new TypeError(
					prefix === "/"
						? "onNoRoute() was called twice"
						: `onNoRoute() was called twice for the prefix "${prefix}"`,
				);
			}
			seen.add(prefix);
		}
		const own = options.onUnhandledError;
		type Report = (error: unknown, ctx: any) => void;

		// The route hooks, each with the routes that have it among their
		// hooks. The hooks before it are the same for all of them.
		interface Place {
			hook: Hook;
			before: Hook[];
			// How many route hooks are before it.
			depth: number;
			// Where its routes are in `routes`.
			routes: number[];
		}
		const places = new Map<Hook, Place>();
		const show = (route: RouteRecord, at: number) => {
			let depth = 0;
			route.hooks.forEach((hook, index) => {
				if (hook.type !== ON_ROUTES_RESOLVED) return;
				let entry = places.get(hook);
				if (!entry) {
					entry = {
						hook,
						before: route.hooks.slice(0, index),
						depth,
						routes: [],
					};
					places.set(hook, entry);
				}
				entry.routes.push(at);
				depth++;
			});
		};
		routes.forEach(show);
		// A route hook with no route after it runs all the same, and is given
		// none: it may add some, and it is where a plugin can say that it was
		// used too late.
		for (const { hook, before } of this.#routeHookPlaces()) {
			if (places.has(hook)) continue;
			let depth = 0;
			for (const earlier of before) {
				if (earlier.type === ON_ROUTES_RESOLVED) depth++;
			}
			places.set(hook, { hook, before, depth, routes: [] });
		}
		// The last one added runs first: what it adds is under the ones that
		// were added before it, and they are shown it. Nothing that a hook
		// adds is under that hook, or under one that has run.
		const order = [...places.values()]
			.reverse()
			.sort((a, b) => b.depth - a.depth);
		// What a route hook asks the routes while a request is answered. It is
		// there when the routes are put together, after the hooks have run.
		const asked: {
			find?: (method: string, path: string) => ResolvedRoute | undefined;
		} = {};
		// A route is shown as it is when the hook runs: with what the hooks
		// that have run have used for it.
		const shown = new WeakMap<RouteRecord, ResolvedRoute>();
		for (const { hook, before, routes: indexes } of order) {
			let running = true;
			const seen = new Map<ResolvedRoute, number>();
			// The routes as they were before this hook used anything for them.
			const received = new Map<ResolvedRoute, RouteRecord>();
			for (const index of indexes) {
				const route = routes[index]!;
				let resolved = shown.get(route);
				if (!resolved) {
					resolved = resolvedRoute(
						route.method,
						route.pattern,
						route.prefix ?? "/",
						route.generated === true,
						route.aliasOf,
						route.hooks,
					);
					shown.set(route, resolved);
				}
				seen.set(resolved, index);
				received.set(resolved, route);
			}
			// How many hooks each route was given, so that they stay in order.
			const used = new Map<number, number>();

			try {
				hook.fn!(
					Object.freeze({
						routes: Object.freeze([...seen.keys()]),
						prefix: hook.key,
						use: (resolved: ResolvedRoute, chain: any) => {
							if (!running) {
								throw new Error(
									"A chain can only be used for a route while the onRoutesResolved hook runs",
								);
							}
							const index = seen.get(resolved);
							if (index === undefined) {
								throw new TypeError(
									"A chain can only be used for a route that was passed to the hook",
								);
							}
							if (chain instanceof App) {
								throw new TypeError(
									"A chain that is used for a route cannot have routes of its own",
								);
							}
							const route = routes[index]!;
							const added = hooksOf(chain);
							const count = used.get(index) ?? 0;
							used.set(index, count + added.length);
							const hooks = route.hooks.slice();
							hooks.splice(hooks.indexOf(hook) + 1 + count, 0, ...added);
							// A route of the app is not changed: the handler has its own.
							routes[index] = { ...route, hooks };
						},
						alias: (
							resolved: ResolvedRoute,
							pattern: string,
							options: AliasOptions<any> = {},
						) => {
							if (!running) {
								throw new Error(
									"A route can only be given an alias while the onRoutesResolved hook runs",
								);
							}
							const route = received.get(resolved);
							if (!route) {
								throw new TypeError(
									"An alias can only be added for a route that was passed to the hook",
								);
							}
							const method = options.method ?? route.method;
							checkMethod(method, pattern);
							const { names } = parsePattern(pattern);
							const where = `Alias ${method} ${pattern} of ${route.pattern}`;

							const chain = options.use;
							if (chain instanceof App) {
								throw new TypeError(
									`${where}: a chain that is used for an alias cannot have routes of its own`,
								);
							}
							const added = chain ? hooksOf(chain) : [];

							const params: Record<string, string> = {};
							// Those of the route, when it is an alias itself, are
							// there unless the pattern has them.
							for (const name in route.params) {
								if (!names.includes(name)) params[name] = route.params[name]!;
							}
							for (const name in options.params) {
								if (names.includes(name)) {
									throw new TypeError(
										`${where}: the parameter "${name}" is both in the pattern and in \`params\``,
									);
								}
								params[name] = options.params[name]!;
							}
							if (!added.some((hook) => hook.key === "params")) {
								for (const name of parsePattern(route.pattern).names) {
									if (names.includes(name) || Object.hasOwn(params, name)) {
										continue;
									}
									throw new TypeError(
										`${where}: the parameter "${name}" is missing. Add it to the pattern, or give its value in \`params\``,
									);
								}
							}

							const prefix = aliasPrefix(route, pattern, options.prefix);
							const handler = route.hooks.at(-1)!;
							if (
								prefix === undefined &&
								(handler.fn as { [STRIPS_PREFIX]?: boolean })[STRIPS_PREFIX]
							) {
								throw new TypeError(
									`${where}: the route's handler removes the prefix "${route.prefix}" from the path, and the alias has another. Give the alias's own in \`prefix\``,
								);
							}

							// The hooks go where this hook is. The meta goes last,
							// so that it wins over the route's. An alias with
							// parameters begins with the hook that sets them, and
							// an alias of it gets its own.
							const hooks = route.hooks.slice(route.params ? 1 : 0, -1);
							hooks.splice(
								hooks.indexOf(hook) + 1,
								0,
								...added.filter((hook) => hook.type !== META),
							);
							hooks.push(...added.filter((hook) => hook.type === META));
							hooks.push(handler);

							const alias: RouteRecord = {
								method,
								pattern,
								hooks,
								prefix: prefix ?? "/",
								generated: true,
								aliasOf: route.aliasOf ?? route.pattern,
							};
							if (Object.keys(params).length > 0) {
								alias.params = params;
								// Before every other hook, and in the context that
								// they all begin with, so that no other route pays
								// for it.
								hooks.unshift(
									handlerHook((ctx: { params: object }) => {
										ctx.params = { ...ctx.params, ...params };
									}),
								);
							}
							routes.push(alias);
							show(alias, routes.length - 1);
						},
						add: (method: string, pattern: string, ...args: any[]) => {
							if (!running) {
								throw new Error(
									"A route can only be added while the onRoutesResolved hook runs",
								);
							}
							checkMethod(method, pattern);
							parsePattern(pattern);
							const hooks = before.slice();
							for (let i = 0; i < args.length - 1; i++) {
								if (args[i] instanceof App) {
									throw new TypeError(
										`Route ${method} ${pattern}: a chain that is passed to a route cannot have routes of its own`,
									);
								}
								hooks.push(...hooksOf(args[i]));
							}
							hooks.push(handlerHook(args[args.length - 1]));
							const route = { method, pattern, hooks, generated: true };
							routes.push(route);
							show(route, routes.length - 1);
						},
						find: (method: string, path: string) => {
							if (!asked.find) {
								throw new Error(
									"find() can only be called while a request is handled, not while the onRoutesResolved hook runs",
								);
							}
							return asked.find(method, path);
						},
					}),
				);
			} finally {
				// Also when the hook has thrown.
				running = false;
			}
		}

		// The routes are put together now, so that a malformed pattern, and a
		// route that is there twice when that is asked for, is reported when
		// the handler is made, not on the first request. A route's data is its
		// index.
		const matcher = new RouteMatcher<number>();
		routes.forEach((route, index) => {
			const first = matcher.add(route.method, route.pattern, index);
			// A route that a hook added is there for what no other route
			// answers, so it is never one too many.
			if (
				first !== undefined &&
				options.rejectDuplicateRoutes &&
				!route.generated
			) {
				const earlier = routes[first]!.pattern;
				throw new TypeError(
					`Route ${route.method || "(every method)"} ${route.pattern} is already registered` +
						(earlier === route.pattern ? "" : ` as ${earlier}`),
				);
			}
		});
		const find = options.compileMatcher
			? options.compileMatcher(matcher)
			: (method: string, path: string) => matcher.find(method, path);

		// A route as a request has it. The same object for every request to
		// the route, and for a route hook that looks for it.
		const resolved: (ResolvedRoute | undefined)[] = [];
		const routeAt = (index: number): ResolvedRoute => {
			const route = routes[index]!;
			return (resolved[index] ??= resolvedRoute(
				route.method,
				route.pattern,
				route.prefix ?? "/",
				route.generated === true,
				route.aliasOf,
				route.hooks,
			));
		};
		asked.find = (method, path) => {
			const result = find(method, path);
			return result.found ? routeAt(result.data) : undefined;
		};

		// What depends on the keys of the host's context, which may only be
		// known on the first request.
		interface Prepared {
			baseKeys: readonly string[];
			baseTemplate: Record<string, unknown>;
			plans: Plan[];
			// For a request that no route answers: without hooks, and inside
			// the hooks of each `onNoRoute`. The last entry of these is
			// replaced for every request, by one that knows why.
			plain: Plan;
			noRoutes: Plan[];
		}

		const prepare = (baseKeys: readonly string[]): Prepared => {
			const routeKeys = [...baseKeys, "params", "route"];
			const placeholder = handlerHook(() => undefined);

			return {
				baseKeys,
				baseTemplate: Object.fromEntries(
					baseKeys.map((key) => [key, undefined]),
				),
				plans: routes.map((route, index) => {
					const plan = compile(route.hooks, routeKeys);
					// The same object for every request to the route. A
					// context is a copy of the template, so nothing is done
					// for a request but to copy one more key.
					plan.template.route = routeAt(index);
					return plan;
				}),
				plain: compile([placeholder], baseKeys),
				noRoutes: noRoutes.map((record) =>
					compile([...record.hooks, placeholder], baseKeys),
				),
			};
		};

		let prepared = options.baseKeys && prepare(options.baseKeys);

		// The answer for a request that no route answers, through the hooks of
		// the `onNoRoute` that it is under. With `hooks` false it is the plain
		// answer through no hooks at all.
		const miss = (
			p: Prepared,
			base: any,
			path: string,
			status: 400 | 404 | 405,
			allow: string[] | undefined,
			hooks: boolean,
			rewrites: number,
			report: Report,
		): Awaitable<Serialized> => {
			const plain = (ctx: any) =>
				routing.createMissResponse(ctx, status, allow);

			let from = p.plain;
			let fn: (ctx: any) => unknown = plain;
			const index = hooks
				? noRoutes.findIndex((record) => isUnder(record.prefix, path))
				: -1;
			if (index !== -1) {
				const handler = noRoutes[index]!.handler;
				const miss: NoRoute =
					status === 404
						? NOT_FOUND
						: status === 400
							? BAD_PARAMETER
							: { status, allow: allow ?? [] };
				from = p.noRoutes[index]!;
				// A handler that returns nothing leaves it to the plain answer.
				fn = (ctx) => {
					const answer = handler(miss, ctx);
					// Whatever has a `then` is waited for, as in the run.
					return typeof (answer as { then?: unknown } | null | undefined)
						?.then === "function"
						? Promise.resolve(answer).then(
								(value: unknown) => value ?? plain(ctx),
							)
						: (answer ?? plain(ctx));
				};
			}

			const entries = from.entries.slice();
			entries[entries.length - 1] = { ...entries[entries.length - 1]!, fn };
			const plan = { ...from, entries };
			const ctx = { ...plan.template };

			const baseKeys = p.baseKeys;
			for (let i = 0; i < baseKeys.length; i++) {
				const key = baseKeys[i]!;
				ctx[key] = base[key];
			}

			return run(
				plan,
				protocol,
				report,
				ctx,
				// A hook of the chain that declines here has nothing left to
				// go on to but the plain answer. Without hooks, nothing can
				// decline.
				hooks
					? (_plan, _state, target) =>
							target === undefined
								? miss(p, base, path, status, allow, false, rewrites, report)
								: rewriteTo(base, target, rewrites, report)
					: undefined,
			);
		};

		// A route declined: the request goes to the next one that matches it,
		// as if the ones in `declined` were not there. Always by the plain
		// engine, which is the one that can leave routes out.
		const next = (
			base: any,
			declined: Set<number>,
			rewrites: number,
			report: Report,
		): Awaitable<Serialized> => {
			const p = prepared!;
			const path = routing.path(base);
			const result = matcher.findNext(routing.method(base), path, declined);
			if (!result.found) {
				return miss(
					p,
					base,
					path,
					result.status,
					result.allow,
					true,
					rewrites,
					report,
				);
			}

			const plan = p.plans[result.data]!;
			const ctx = { ...plan.template };
			ctx.params = result.params;
			const baseKeys = p.baseKeys;
			for (let i = 0; i < baseKeys.length; i++) {
				const key = baseKeys[i]!;
				ctx[key] = base[key];
			}

			return run(plan, protocol, report, ctx, (plan, _state, target) =>
				target === undefined
					? next(base, declined.add(p.plans.indexOf(plan)), rewrites, report)
					: rewriteTo(base, target, rewrites, report),
			);
		};

		// A route, or `onNoRoute`, sent the request to another path: it gets
		// that path and is routed from the start, with nothing left out. It
		// has been rewritten `rewrites` times before.
		const rewriteTo = (
			base: any,
			target: string,
			rewrites: number,
			report: Report,
		): Awaitable<Serialized> => {
			try {
				if (rewrites === MAX_REWRITES) {
					throw new Error(
						`The request was rewritten more than ${MAX_REWRITES} times, last to ${target}`,
					);
				}
				routing.rewrite(base, target);
			} catch (error) {
				try {
					report(error, base);
				} catch {
					// Nothing sensible is left to do with an error from the reporter.
				}
				return protocol.createErrorResponse(error, base);
			}
			return next(base, new Set(), rewrites + 1, report);
		};

		// For the first route of a request. It is one function for every
		// request, so that a request whose route does not decline pays nothing
		// for the ones that do.
		const declineFirst = (
			plan: Plan,
			base: any,
			target: string | undefined,
			report: Report,
		): Awaitable<Serialized> =>
			target === undefined
				? next(base, new Set([prepared!.plans.indexOf(plan)]), 0, report)
				: rewriteTo(base, target, 0, report);

		// What an adapter gives as its own `onUnhandledError` is what the
		// request reports to when the handler was made without one.
		const dispatch = (base: any, fallback?: Report): Awaitable<Serialized> => {
			const report = own ?? fallback ?? printError;
			const p = (prepared ??= prepare(Object.keys(base)));
			const path = routing.path(base);
			const result = find(routing.method(base), path);

			if (!result.found) {
				return miss(
					p,
					base,
					path,
					result.status,
					result.allow,
					true,
					0,
					report,
				);
			}

			const plan = p.plans[result.data]!;
			const ctx = { ...plan.template };
			ctx.params = result.params;

			const baseKeys = p.baseKeys;
			for (let i = 0; i < baseKeys.length; i++) {
				const key = baseKeys[i]!;
				ctx[key] = base[key];
			}

			return run(plan, protocol, report, ctx, declineFirst, base);
		};

		const result = dispatch as Handler<Requires, Serialized, any>;
		result.createContext = () => {
			if (!prepared) {
				throw new Error(
					"createContext() needs prepare() or the baseKeys option",
				);
			}
			return { ...prepared.baseTemplate } as Requires;
		};
		result.prepare = (baseKeys) => {
			prepared ??= prepare(baseKeys);
		};
		result.run = dispatch;
		// The interface says that it is not to be set, which is for others.
		(result as { onUnhandledError: typeof own }).onUnhandledError = own;
		return result;
	}

	#routing: RoutingProtocol<Typed, Serialized>;
	#isPlugin: IsPlugin;
	#routes: RouteRecord[] = [];
	#noRoutes: NoRouteRecord[] = [];
	#hookPlaces: HookPlace[] = [];

	static {
		for (const [name, method] of [
			["get", "GET"],
			["post", "POST"],
			["put", "PUT"],
			["patch", "PATCH"],
			["delete", "DELETE"],
			["head", "HEAD"],
			["options", "OPTIONS"],
			["all", ""],
		] as const) {
			(this.prototype as any)[name] = function (
				this: App<any, any, any, any>,
				pattern: string,
				...args: any[]
			) {
				return (this.route as any)(method, pattern, ...args);
			};
		}
	}
}

/** The routes of an app, as a union of `RouteDef`. */
export type RoutesOf<A> =
	A extends App<any, any, any, any, any, infer Routes, any> ? Routes : never;

/**
 * Returns the functions that start an app and a plugin with a response
 * protocol and a routing protocol. `Base` is the context that they require
 * when they are started without a type argument.
 */
export function defineApp<
	Typed,
	Serialized,
	E extends Kind = ComposerKind<Typed, Serialized>,
	Base extends object = {},
>(
	protocol: ResponseProtocol<Typed, Serialized>,
	routing: RoutingProtocol<Typed, Serialized>,
): {
	app: <Requires extends object = Base>() => App<
		Requires,
		{},
		Typed,
		Serialized,
		never,
		never,
		false,
		E
	>;
	plugin: <Requires extends object = Base>() => App<
		Requires,
		{},
		Typed,
		Serialized,
		never,
		never,
		true,
		E
	>;
} {
	return {
		app: () => new App(protocol, routing, false),
		plugin: () => new App(protocol, routing, true),
	};
}
