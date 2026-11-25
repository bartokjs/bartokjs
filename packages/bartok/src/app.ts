import {
	compile,
	Composer,
	handlerHook,
	hooksOf,
	protocolOf,
	run,
	type Awaitable,
	type Context,
	type ComposerKind,
	type CreateHandlerOptions,
	type Define,
	type Handler,
	type Hook,
	type Kind,
	type Plan,
	type RequirementsMet,
	type Resolved,
	type ResponseProtocol,
} from "./composer.ts";
import { RouteMatcher, type FindResult } from "./route-matcher.ts";
import { parsePattern, type PathParams } from "./route-pattern.ts";

/**
 * What an app needs to know about requests and responses to route them. The
 * app itself knows nothing about HTTP.
 */
export interface RoutingProtocol<Typed, Serialized> {
	/** The method of the request that a context is for. */
	method(ctx: any): string;
	/** The path of that request, in canonical form. */
	path(ctx: any): string;
	/**
	 * The response when no route can answer: 404 when none has the path, 405
	 * when routes have the path but not the method (`allow` lists the methods
	 * they do have), 400 when a parameter cannot be decoded.
	 */
	createMissResponse(
		ctx: any,
		status: 400 | 404 | 405,
		allow: string[] | undefined,
	): Awaitable<Typed | Serialized>;
}

/** One route, as an app's type records it. */
export interface RouteDef<Method extends string, Pattern extends string, R> {
	method: Method;
	pattern: Pattern;
	/** Every typed response that the route can give. */
	response: R;
}

/** The kind of an app: its methods give an app back. */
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
	Routes extends RouteDef<infer M, infer P, infer R>
		? RouteDef<M, P, Resolved<E, Ctx, R> | Produced>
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
	Routes extends RouteDef<infer M, infer P, infer R>
		? RouteDef<M, Join<Prefix, P>, R>
		: never;

// Every typed response that the routes can give.
type ResponsesOf<Routes> =
	Routes extends RouteDef<any, any, infer R> ? R : never;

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
// the route's plugins can give, and what the handler returns.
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
			Define<Provides, "params", PathParams<Pattern>>,
			Plugins
	  >
	| Resolved<
			E,
			Context<
				Requires,
				After<Define<Provides, "params", PathParams<Pattern>>, Plugins>
			>,
			Extract<Awaited<H>, Typed>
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
		After<Define<Provides, "params", PathParams<Pattern>>, Plugins>
	>,
) => H) &
	([
		Unmet<Requires, Define<Provides, "params", PathParams<Pattern>>, Plugins>,
	] extends [never]
		? unknown
		: {
				"A plugin of this route requires what the context does not have": Unmet<
					Requires,
					Define<Provides, "params", PathParams<Pattern>>,
					Plugins
				>;
			});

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
	H extends Awaitable<Typed | Serialized>,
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
			>
	  >,
	IsPlugin,
	E
>;

export interface AppHandlerOptions<
	Requires,
> extends CreateHandlerOptions<Requires> {
	/**
	 * Turns the matcher into a faster function. Pass `compileRouteMatcher`
	 * where code may be generated from strings; without it the routes are
	 * matched by walking a tree, which works everywhere.
	 */
	compileMatcher?: <T>(
		matcher: RouteMatcher<T>,
	) => (method: string, path: string) => FindResult<T>;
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
function checkPrefix(prefix: string): void {
	const parsed = parsePattern(prefix);
	if (parsed.names.length > 0) {
		throw new TypeError(
			`Invalid prefix "${prefix}": a prefix cannot have parameters`,
		);
	}
}

// See the type `Join`. Both are in canonical form already.
function joinPattern(prefix: string, pattern: string): string {
	if (prefix === "/") return pattern;
	return pattern === "/" ? prefix : prefix + pattern;
}

// A route as it is kept: the hooks that apply to it, with its handler last.
interface RouteRecord {
	method: string;
	pattern: string;
	hooks: Hook[];
}

/**
 * A chain of hooks that also has routes.
 *
 * It comes in two kinds, which differ only in what happens when another app
 * uses them:
 *
 * - A **plugin** is taken as if its calls were written in that place: its
 *   routes are added, and its hooks go on applying to what follows.
 * - An **app** gives its routes and nothing else. Its hooks apply to its own
 *   routes only.
 *
 * In both cases the hooks that the using app had before the `use` apply to
 * the routes that come in. Hooks apply forward only: one that is added after
 * a route does not touch it.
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
	declare readonly $routes?: [Routes];
	/** Type only, never set: tells a plugin from an app. */
	declare readonly $isPlugin?: IsPlugin;

	/**
	 * Adds a route for any method. An empty method stands for every method.
	 * The handler's context has the parameters of the pattern as `params`.
	 *
	 * Chains of hooks (from `compose`) can stand between the pattern and the
	 * handler. They apply to this route only, in the order given, after the
	 * hooks of the chain: `post("/users", parseJson(), auth, handler)`.
	 */
	route<
		Method extends string,
		Pattern extends string,
		Plugins extends readonly RoutePlugin<Typed, Serialized>[],
		H extends Awaitable<Typed | Serialized>,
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
				>
		  >,
		IsPlugin,
		E
	> {
		// A malformed pattern is reported here, where it was written.
		parsePattern(pattern);

		const handler = args[args.length - 1] as (ctx: any) => unknown;
		const hooks = hooksOf(this).slice();
		for (let i = 0; i < args.length - 1; i++) {
			const plugin = args[i] as Composer<any, any, any, any, any, any>;
			if (plugin instanceof App) {
				throw new TypeError(
					`Route ${method} ${pattern}: only a chain without routes can be given to one route`,
				);
			}
			hooks.push(...hooksOf(plugin));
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
	 * Takes in another chain as it is now.
	 *
	 * - An app gives its routes. Its hooks stay with them.
	 * - A plugin gives its routes, and its hooks go on in this chain.
	 * - A chain without routes (from `compose`) gives its hooks.
	 *
	 * With a prefix, the routes that come in are put under it:
	 * `use("/api", users)` makes the route `/users/{id}` of `users` the route
	 * `/api/users/{id}`, and its route `/` the route `/api`. A prefix is
	 * literal text in whole segments, without a slash at its end. It is for
	 * routes, so what is used has to be an app or a plugin; hooks have no
	 * paths, and a plugin's hooks go on in this chain as they do without one.
	 */
	override use<R extends object, P extends object, OP extends Typed, OR>(
		other: App<R, P, Typed, Serialized, OP, OR, false, any> &
			RequirementsMet<Context<Requires, Provides>, R>,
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
		other: App<R, P, Typed, Serialized, OP, OR, true, any> &
			RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Omit<Provides, keyof P> & P,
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
		Omit<Provides, keyof P> & P,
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
	>(
		prefix: Prefix,
		other: App<R, P, Typed, Serialized, OP, OR, false, any> &
			RequirementsMet<Context<Requires, Provides>, R>,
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
	override use<
		Prefix extends string,
		R extends object,
		P extends object,
		OP extends Typed,
		OR,
	>(
		prefix: Prefix,
		other: App<R, P, Typed, Serialized, OP, OR, true, any> &
			RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Omit<Provides, keyof P> & P,
		Typed,
		Serialized,
		Produced | Resolved<E, Context<Requires, Provides>, OP>,
		| Routes
		| Under<E, Context<Requires, Provides>, Prefixed<Prefix, OR>, Produced>,
		IsPlugin,
		E
	>;
	override use(
		prefixOrOther: string | Composer<any, any, Typed, Serialized, any, any>,
		maybeOther?: Composer<any, any, Typed, Serialized, any, any>,
	): any {
		const prefixed = typeof prefixOrOther === "string";
		const other = (prefixed ? maybeOther : prefixOrOther)!;
		if (prefixed) {
			checkPrefix(prefixOrOther);
			if (!(other instanceof App)) {
				throw new TypeError(
					`Only an app or a plugin can be used under the prefix "${prefixOrOther}": a chain from compose has no routes`,
				);
			}
		}

		if (!(other instanceof App)) return super.use(other as any);

		// The routes come under the hooks that this chain has so far.
		const hooks = hooksOf(this);
		const before = hooks.slice();
		for (const route of (other as App<any, any, any, any>).#routes) {
			this.#routes.push({
				method: route.method,
				pattern: prefixed
					? joinPattern(prefixOrOther, route.pattern)
					: route.pattern,
				hooks: [...before, ...route.hooks],
			});
		}
		if (other.#isPlugin) hooks.push(...hooksOf(other));
		return this;
	}

	/**
	 * Adds routes with hooks of their own, written in place. The callback
	 * gets an app that starts with this chain's hooks; the routes it adds
	 * become routes of this chain, and the hooks it adds stay with them.
	 *
	 * With a prefix, the routes of the group are put under it, as with `use`:
	 * in `useGroup("/admin", (admin) => admin.get("/users", ...))` the route
	 * is `/admin/users`.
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
		const prefix =
			typeof prefixOrBuild === "string" ? prefixOrBuild : undefined;
		const build = (prefix === undefined ? prefixOrBuild : maybeBuild) as (
			group: any,
		) => App<any, any, any, any>;
		if (prefix !== undefined) checkPrefix(prefix);

		const group = new App<any, any, Typed, Serialized>(
			protocolOf(this),
			this.#routing,
			false,
		);
		hooksOf(group).push(...hooksOf(this));
		// Its routes already have this chain's hooks in front.
		for (const route of build(group).#routes) {
			this.#routes.push(
				prefix === undefined
					? route
					: { ...route, pattern: joinPattern(prefix, route.pattern) },
			);
		}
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
		return copy;
	}

	/**
	 * Makes the function that an adapter calls: it finds the route for a
	 * request and runs it inside its hooks.
	 *
	 * A request that no route can answer runs inside this chain's own hooks,
	 * like a route that was added last. With a `handler`, that handler
	 * answers when no route has the path; without one, the answer is a plain
	 * 404. A 405 and a 400 are always plain.
	 */
	override createHandler(
		options?: AppHandlerOptions<Requires>,
	): Handler<Requires, Serialized, Extract<ResponsesOf<Routes>, Typed>>;
	override createHandler<H extends Awaitable<Typed | Serialized>>(
		handler: (ctx: Context<Requires, Provides>) => H,
		options?: AppHandlerOptions<Requires>,
	): Handler<
		Requires,
		Serialized,
		Extract<ResponsesOf<Routes>, Typed> | Produced | Extract<Awaited<H>, Typed>
	>;
	override createHandler(
		handlerOrOptions?: ((ctx: any) => unknown) | AppHandlerOptions<Requires>,
		maybeOptions?: AppHandlerOptions<Requires>,
	): Handler<Requires, Serialized, any> {
		const notFound =
			typeof handlerOrOptions === "function" ? handlerOrOptions : undefined;
		const options =
			(typeof handlerOrOptions === "function"
				? maybeOptions
				: handlerOrOptions) ?? {};

		const protocol = protocolOf(this);
		const routing = this.#routing;
		// As they are now: a later change to the chain does not reach the
		// handler.
		const rootHooks = hooksOf(this).slice();
		const routes = this.#routes.slice();
		const onUnhandledError =
			options.onUnhandledError ?? ((error: unknown) => console.error(error));

		// The routes are put together now, so that a route that is there twice
		// is reported when the handler is made, not on the first request. A
		// route's data is its index.
		const matcher = new RouteMatcher<number>();
		routes.forEach((route, index) => {
			matcher.add(route.method, route.pattern, index);
		});
		const find = options.compileMatcher
			? options.compileMatcher(matcher)
			: (method: string, path: string) => matcher.find(method, path);

		// What depends on the keys of the host's context, which may only be
		// known on the first request.
		interface Prepared {
			baseKeys: readonly string[];
			baseTemplate: Record<string, unknown>;
			plans: Plan[];
			notFound: Plan;
			badRequest: Plan;
			// Its last entry is replaced for every request, by one that knows
			// the allowed methods.
			methodNotAllowed: Plan;
		}

		const prepare = (baseKeys: readonly string[]): Prepared => {
			const routeKeys = [...baseKeys, "params"];

			const miss = (handler: (ctx: any) => unknown) =>
				compile([...rootHooks, handlerHook(handler)], baseKeys);

			return {
				baseKeys,
				baseTemplate: Object.fromEntries(
					baseKeys.map((key) => [key, undefined]),
				),
				plans: routes.map((route) => compile(route.hooks, routeKeys)),
				notFound: miss(
					notFound ??
						((ctx: any) => routing.createMissResponse(ctx, 404, undefined)),
				),
				badRequest: miss((ctx) =>
					routing.createMissResponse(ctx, 400, undefined),
				),
				methodNotAllowed: miss((ctx) =>
					routing.createMissResponse(ctx, 405, []),
				),
			};
		};

		let prepared = options.baseKeys && prepare(options.baseKeys);

		const dispatch = (base: any): Awaitable<Serialized> => {
			const p = (prepared ??= prepare(Object.keys(base)));
			const result = find(routing.method(base), routing.path(base));

			let plan: Plan;
			let ctx: Record<string, unknown>;
			if (result.found) {
				plan = p.plans[result.data]!;
				ctx = { ...plan.template };
				ctx.params = result.params;
			} else {
				if (result.status === 404) {
					plan = p.notFound;
				} else if (result.status === 400) {
					plan = p.badRequest;
				} else {
					const allow = result.allow;
					const entries = p.methodNotAllowed.entries.slice();
					entries[entries.length - 1] = {
						...entries[entries.length - 1]!,
						fn: (ctx: any) => routing.createMissResponse(ctx, 405, allow),
					};
					plan = { ...p.methodNotAllowed, entries };
				}
				ctx = { ...plan.template };
			}

			const baseKeys = p.baseKeys;
			for (let i = 0; i < baseKeys.length; i++) {
				const key = baseKeys[i]!;
				ctx[key] = base[key];
			}

			return run(plan, protocol, onUnhandledError, ctx);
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
		return result;
	}

	#routing: RoutingProtocol<Typed, Serialized>;
	#isPlugin: IsPlugin;
	#routes: RouteRecord[] = [];

	static {
		for (const [name, method] of [
			["get", "GET"],
			["post", "POST"],
			["put", "PUT"],
			["patch", "PATCH"],
			["delete", "DELETE"],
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
 * Binds a response protocol and a routing protocol, returning the functions
 * that start an app and a plugin. `Base` is what they need when they are
 * started without saying so.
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
