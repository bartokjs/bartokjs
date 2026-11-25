import {
	compile,
	Composer,
	handlerHook,
	hooksOf,
	protocolOf,
	run,
	type Awaitable,
	type Context,
	type CreateHandlerOptions,
	type Define,
	type Handler,
	type Hook,
	type Kind,
	type Plan,
	type RequirementsMet,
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
		status: 400 | 404 | 405,
		allow: string[] | undefined,
	): Typed | Serialized;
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
> extends Kind {
	type: App<
		this["requires"],
		this["provides"],
		Typed,
		Serialized,
		this["produced"],
		Routes,
		IsPlugin
	>;
}

// The routes of an app that is used, as they are inside the app that uses
// it: its hooks so far can answer first, with what they produce.
type Under<Routes, Produced> =
	Routes extends RouteDef<infer M, infer P, infer R>
		? RouteDef<M, P, R | Produced>
		: never;

// Every typed response that the routes can give.
type ResponsesOf<Routes> =
	Routes extends RouteDef<any, any, infer R> ? R : never;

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
> = <Pattern extends string, H extends Awaitable<Typed | Serialized>>(
	pattern: Pattern,
	handler: (
		ctx: Context<Requires, Define<Provides, "params", PathParams<Pattern>>>,
	) => H,
) => App<
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced,
	Routes | RouteDef<Method, Pattern, Produced | Extract<Awaited<H>, Typed>>,
	IsPlugin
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
> extends Composer<
	Requires,
	Provides,
	Typed,
	Serialized,
	Produced,
	AppKind<Typed, Serialized, Routes, IsPlugin>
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
	 */
	route<
		Method extends string,
		Pattern extends string,
		H extends Awaitable<Typed | Serialized>,
	>(
		method: Method,
		pattern: Pattern,
		handler: (
			ctx: Context<Requires, Define<Provides, "params", PathParams<Pattern>>>,
		) => H,
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes | RouteDef<Method, Pattern, Produced | Extract<Awaited<H>, Typed>>,
		IsPlugin
	> {
		// A malformed pattern is reported here, where it was written.
		parsePattern(pattern);
		this.#routes.push({
			method,
			pattern,
			hooks: [...hooksOf(this), handlerHook(handler)],
		});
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
		IsPlugin
	>;
	declare post: RouteMethod<
		"POST",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin
	>;
	declare put: RouteMethod<
		"PUT",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin
	>;
	declare patch: RouteMethod<
		"PATCH",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin
	>;
	declare delete: RouteMethod<
		"DELETE",
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin
	>;

	/**
	 * Takes in another chain as it is now.
	 *
	 * - An app gives its routes. Its hooks stay with them.
	 * - A plugin gives its routes, and its hooks go on in this chain.
	 * - A chain without routes (from `compose`) gives its hooks.
	 */
	override use<R extends object, P extends object, OP extends Typed, OR>(
		other: App<R, P, Typed, Serialized, OP, OR, false> &
			RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes | Under<OR, Produced>,
		IsPlugin
	>;
	override use<R extends object, P extends object, OP extends Typed, OR>(
		other: App<R, P, Typed, Serialized, OP, OR, true> &
			RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Omit<Provides, keyof P> & P,
		Typed,
		Serialized,
		Produced | OP,
		Routes | Under<OR, Produced>,
		IsPlugin
	>;
	override use<R extends object, P extends object, OP extends Typed>(
		other: Composer<R, P, Typed, Serialized, OP, any> &
			RequirementsMet<Context<Requires, Provides>, R>,
	): App<
		Requires,
		Omit<Provides, keyof P> & P,
		Typed,
		Serialized,
		Produced | OP,
		Routes,
		IsPlugin
	>;
	override use(other: Composer<any, any, Typed, Serialized, any, any>): any {
		if (!(other instanceof App)) return super.use(other as any);

		// The routes come under the hooks that this chain has so far.
		const hooks = hooksOf(this);
		const before = hooks.slice();
		for (const route of (other as App<any, any, any, any>).#routes) {
			this.#routes.push({ ...route, hooks: [...before, ...route.hooks] });
		}
		if (other.#isPlugin) hooks.push(...hooksOf(other));
		return this;
	}

	/**
	 * Adds routes with hooks of their own, written in place. The callback
	 * gets an app that starts with this chain's hooks; the routes it adds
	 * become routes of this chain, and the hooks it adds stay with them.
	 */
	useGroup<GroupRoutes>(
		build: (
			group: App<Requires, Provides, Typed, Serialized, Produced, never, false>,
		) => App<any, any, Typed, Serialized, any, GroupRoutes, boolean>,
	): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes | GroupRoutes,
		IsPlugin
	> {
		const group = new App<any, any, Typed, Serialized>(
			protocolOf(this),
			this.#routing,
			false,
		);
		hooksOf(group).push(...hooksOf(this));
		// Its routes already have this chain's hooks in front.
		this.#routes.push(...build(group as any).#routes);
		return this as any;
	}

	/** Returns an independent copy of this chain, with its routes. */
	override fork(): App<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced,
		Routes,
		IsPlugin
	> {
		const copy = new App<
			Requires,
			Provides,
			Typed,
			Serialized,
			Produced,
			Routes,
			IsPlugin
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
					notFound ?? (() => routing.createMissResponse(404, undefined)),
				),
				badRequest: miss(() => routing.createMissResponse(400, undefined)),
				methodNotAllowed: miss(() => routing.createMissResponse(405, [])),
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
						fn: () => routing.createMissResponse(405, allow),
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
				throw new Error("createContext() needs the baseKeys option");
			}
			return { ...prepared.baseTemplate } as Requires;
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
				handler: (ctx: any) => any,
			) {
				return this.route(method, pattern, handler);
			};
		}
	}
}

/** The routes of an app, as a union of `RouteDef`. */
export type RoutesOf<A> =
	A extends App<any, any, any, any, any, infer Routes, any> ? Routes : never;

/**
 * Binds a response protocol and a routing protocol, returning the functions
 * that start an app and a plugin.
 */
export function defineApp<Typed, Serialized>(
	protocol: ResponseProtocol<Typed, Serialized>,
	routing: RoutingProtocol<Typed, Serialized>,
): {
	app: <Requires extends object = {}>() => App<
		Requires,
		{},
		Typed,
		Serialized,
		never,
		never,
		false
	>;
	plugin: <Requires extends object = {}>() => App<
		Requires,
		{},
		Typed,
		Serialized,
		never,
		never,
		true
	>;
} {
	return {
		app: () => new App(protocol, routing, false),
		plugin: () => new App(protocol, routing, true),
	};
}
