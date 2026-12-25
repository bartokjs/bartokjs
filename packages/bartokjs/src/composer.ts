import type { ResolvedRoutes } from "./app.ts";

/**
 * A value or a promise of a value, as a hook or a handler returns it.
 *
 * Bartok awaits anything that has a `then` method, as `await` does: a
 * `Promise`, a promise from another realm (such as one that the platform
 * created and that a function returns unchanged inside a test runner's
 * sandbox), and a thenable that is not a promise, such as a query builder.
 * An object with a `then` method therefore cannot be a context value as it
 * is. A `derive` that provides the builder itself must wrap it in another
 * object.
 *
 * The types require a `Promise` where a hook returns a response. The type
 * of a `derive`'s value goes through `Awaited`, which unwraps anything that
 * has a `then` method, as the run does.
 */
export type Awaitable<T> = T | Promise<T>;

// What the run asks of what a hook gave, to know whether to wait for it:
// anything with a `then` is waited for, as `await` does. The check is
// written out at each place (a function for it measured slower), and it
// tells the compiler nothing, so what a hook gave is declared there as what
// it is when it is not waited for.
type Thenable = { then?: unknown } | null | undefined;

// What `NO_MATCH` and the result of `rewrite()` are, so that one check
// finds both: the request goes on to other routes, with the path it has
// (`undefined`) or with this one.
class Rerouted {
	readonly path: string | undefined;

	constructor(path: string | undefined) {
		this.path = path;
	}
}

/**
 * The value that a hook or a handler returns, in place of a response, to
 * decline the request. The request goes to the next route that matches it,
 * as if the declining route did not exist. When no route is left, the
 * request gets the response for a request that matches no route.
 *
 * None of the declining route's `afterHandler`, `onError`, and
 * `afterSerialization` hooks run, not even those of the hooks that had
 * already run. The effects of the hooks stay (a body that was read stays
 * read), so a route should decline as early as it can.
 *
 * Only the hooks that run before the handler, and the handler itself, can
 * decline.
 */
export const NO_MATCH: NoMatch = Object.freeze(
	new Rerouted(undefined),
) as unknown as NoMatch;

// An object and not a symbol: an `async` function that returns a `unique
// symbol` is inferred to return a promise of a plain `symbol`, which is then
// no longer told apart from a value.
declare const NO_MATCH_BRAND: unique symbol;
export interface NoMatch {
	readonly [NO_MATCH_BRAND]: true;
}

/**
 * Rewrites the request to another path. A hook or a handler returns the
 * result in place of a response:
 *
 * ```ts
 * app.get("/", () => rewrite("/index.html"));
 * ```
 *
 * The request is routed again from the start, with the new path.
 * `request.path` is the new path, and `request.originalPath` is the path
 * that the request arrived with. The client is not informed (that would be
 * a redirect). The method, the query string, the headers, and the body stay
 * the same.
 *
 * As with `NO_MATCH`, none of the rewriting route's return-path hooks run,
 * and the new path's route starts with its own context. A hook that runs
 * for both routes runs twice for the request. A hook that rewrites every
 * request must therefore recognize the requests that it already rewrote. A
 * request that is rewritten more than 10 times is reported as an unhandled
 * error.
 *
 * @param path The new path, without a query string. It is normalized as a
 * request's path is.
 */
export function rewrite(path: string): Rewrite {
	return new Rerouted(path) as unknown as Rewrite;
}

declare const REWRITE_BRAND: unique symbol;
export interface Rewrite {
	readonly [REWRITE_BRAND]: true;
}

/** `NO_MATCH` or a rewrite: a value that sends the request to other routes. */
export type Reroute = NoMatch | Rewrite;

/**
 * Functions that a composer uses to tell responses apart and to serialize a
 * typed response. The composer itself has no code that is specific to HTTP.
 *
 * A typed response can also be a serialized response. `serialize` is
 * allowed to fill in the response that it receives and return the same
 * object. A value that passes `isTyped` is therefore treated as typed,
 * whatever `isSerialized` returns for it.
 *
 * The reverse must not hold for the types. A response that is only
 * serialized must not be assignable to `Typed`, because the composer
 * collects the typed responses that a chain can return by keeping the types
 * that are assignable to `Typed`.
 */
export interface ResponseProtocol<Typed, Serialized> {
	isTyped(value: unknown): value is Typed;
	isSerialized(value: unknown): value is Serialized;
	serialize(response: Typed, ctx: any): Awaitable<Serialized>;
	/**
	 * Creates the response for an error that reaches the end of the chain
	 * without becoming a response. Receives the error, which was already
	 * reported unless `expected()` returned `true` for it, and the context
	 * that the run started with.
	 */
	createErrorResponse(error: unknown, ctx: any): Serialized;
	/**
	 * Returns whether an error that nothing handled is no failure of the
	 * server, such as the error of a request whose client disconnected.
	 * Such an error is not reported to `onUnhandledError`. Receives the
	 * error and the context that the run started with. Without this
	 * function, every unhandled error is reported. Must not throw.
	 */
	expected?(error: unknown, ctx: any): boolean;
	/**
	 * Returns the response in a form that a hook can change, which is the
	 * response itself if a hook can already change it. Called before a hook
	 * receives a serialized response that no hook received before, and never
	 * when no hook receives the response. Without this function, hooks
	 * receive a response unchanged. Must not throw.
	 */
	changeable?(response: Serialized): Serialized;
}

// Flattens an intersection into a single object type. Applied only where a
// type is read (a hook's `ctx`), never in the `Provides` accumulator.
type Prettify<T> = { [K in keyof T]: T[K] } & {};

/**
 * A route as the handler has it: the type of `ctx.route`, and of the routes
 * that `onRoutesResolved` receives.
 */
export interface ResolvedRoute {
	/** The method. Empty for a route that matches every method. */
	readonly method: string;
	/**
	 * The pattern as the handler matches it, with every prefix that the
	 * route was put under.
	 */
	readonly pattern: string;
	/**
	 * The prefix that the route was put under: the part of the pattern that
	 * comes from the prefixes of the route's groups and apps, and not from
	 * where the route was written. `/` for a route without a prefix, and for
	 * a route that a route hook added.
	 */
	readonly prefix: string;
	/** Whether an `onRoutesResolved` hook added it. */
	readonly generated: boolean;
	/**
	 * For a route that a route hook added with `alias()`, the pattern of the
	 * route that it is an alias of. For an alias of an alias, the pattern of
	 * the route that was written out. `undefined` for any other route.
	 */
	readonly aliasOf: string | undefined;
}

/**
 * The keys that a chain provides after it uses another chain. A key of the
 * other chain replaces a key with the same name.
 */
// An alias, and not written where it is used: of `Omit<Provides, keyof P>`
// in the return type of a method with a type parameter `P`, a declaration
// file keeps the `P` when `Provides` is `{}` (microsoft/TypeScript#65570),
// and names a type that is not there.
export type Extended<Provides, Added> = {
	[K in keyof Provides as K extends keyof Added ? never : K]: Provides[K];
} & Added;

/** A key that already exists is replaced, whatever its old type was. */
export type Define<Provides, K extends string, V> = K extends keyof Provides
	? Omit<Provides, K> & { [key in K]: V }
	: Provides & { [key in K]: V };

/**
 * The property of a hook's function that lists meta entries to set: a list
 * of pairs, each of an entry and the value or function that `meta()` would
 * take for it. A chain that receives such a function sets the entries at the
 * function's position. `responses(map, fn)` and `failsWith(map, fn)` use it
 * to declare something about the routes that the function runs for.
 */
export const BRINGS_META: unique symbol = Symbol.for("bartok.brings-meta");

/**
 * The property of a handler that is `true` when the handler removes its
 * route's prefix from the request's path, as those of `mount()` and
 * `proxy()` do. An alias of its route has to have a prefix of its own.
 */
export const STRIPS_PREFIX: unique symbol = Symbol.for("bartok.strips-prefix");

// Where a context has the meta of its route: a map from entry to value.
// Only the contexts of routes for which an entry was set have it. A symbol,
// so that it is no key of the context for anyone else.
const META_OF = Symbol("meta");

/**
 * A meta entry: the type of its value, and its default value. Created with
 * `defineMeta()`.
 */
export class MetaKey<T, D extends T | undefined = undefined> {
	/** The entry's value for a route on which nothing set the entry. */
	readonly default: D;
	/**
	 * A short description of the entry, if one was given, for tools that
	 * list meta. Works like a `Symbol`'s description, and does not have to
	 * be unique.
	 */
	readonly description: string | undefined;
	// Only so that `T` is part of the type.
	declare readonly "~type"?: T;

	constructor(defaultValue: D, description?: string) {
		this.default = defaultValue;
		this.description = description;
	}

	/**
	 * Returns the entry's value for the route of a context, or the default if
	 * nothing set the entry. Also accepts a route that `onRoutesResolved`
	 * received, in place of a context.
	 */
	get(ctx: object): T | D {
		const values = (ctx as { [META_OF]?: Map<unknown, unknown> })[META_OF];
		return (
			values !== undefined && values.has(this) ? values.get(this) : this.default
		) as T | D;
	}
}

/**
 * Defines a meta entry. Meta is what a route declares about itself when the
 * app is put together, not when a request arrives. A hook can read the meta
 * of a route that is added after the hook.
 *
 * ```ts
 * const bodyLimit = defineMeta(1_000_000);
 *
 * const app = bartok()
 * 	.beforeHandler((ctx) => check(ctx.request, bodyLimit.get(ctx)))
 * 	.post("/notes", () => …) // 1,000,000
 * 	.post("/files", meta(bodyLimit, 50_000_000), () => …);
 * ```
 *
 * The returned object is the entry. Whoever defines an entry decides who
 * can read and set it, by exporting it or not.
 *
 * @param defaultValue The value for a route on which nothing set the entry.
 * Without it, `get()` returns `undefined` for such a route, and the type
 * includes `undefined`. An object is frozen, because every such route gets
 * the same object.
 * @param description A short description of the entry, for tools that list
 * meta. Works like a `Symbol`'s description. Nothing looks an entry up by
 * it, and two entries with the same description are still two entries.
 */
export function defineMeta<T>(): MetaKey<T>;
export function defineMeta<T>(
	defaultValue: undefined,
	description: string,
): MetaKey<T>;
export function defineMeta<T>(
	defaultValue: T,
	description?: string,
): MetaKey<T, T>;
export function defineMeta<T>(
	defaultValue?: T,
	description?: string,
): MetaKey<T, T | undefined> {
	if (typeof defaultValue === "object" && defaultValue !== null) {
		Object.freeze(defaultValue);
	}
	return new MetaKey<T, T | undefined>(defaultValue, description);
}

/**
 * The context that a hook receives: the host's context, with the keys that
 * the chain added.
 */
export type Context<Requires, Provides> = Prettify<
	Omit<Requires, keyof Provides> & Provides
>;

/** Return-path hooks that a `wrap*` hook returns. They receive no `ctx`. */
export interface WrapHooks<Typed, Serialized> {
	afterHandler?: (response: Typed) => Awaitable<Typed | Serialized | void>;
	onError?: (error: unknown) => Awaitable<Typed | Serialized | void>;
	afterSerialization?: (response: Serialized) => Awaitable<Serialized | void>;
	/**
	 * Always runs, and runs last, even when the other three hooks do not run
	 * because a later hook or the handler returned `NO_MATCH` or a rewrite.
	 * See `onCleanup()`.
	 */
	onCleanup?: () => Awaitable<void>;
}

/**
 * The return value of a `wrapDerive` or `wrapRefine` hook: the value for its
 * key, and return-path hooks that share its variables through the closure.
 */
export interface WrapValueHooks<V, Typed, Serialized> extends WrapHooks<
	Typed,
	Serialized
> {
	value: V;
}

// The value a `wrapDerive` or `wrapRefine` hook gives its key.
type WrapValue<R, Typed, Serialized> = R extends Typed | Serialized
	? never
	: R extends { value: infer V }
		? V
		: never;

// The typed responses a `wrap` hook can add: one it returns to skip the
// rest, and whatever its `afterHandler` and `onError` hooks return.
type WrapProduced<R, Typed> =
	| Extract<R, Typed>
	| (R extends { afterHandler?: (...args: any[]) => infer X }
			? Extract<Awaited<X>, Typed>
			: never)
	| (R extends { onError?: (...args: any[]) => infer X }
			? Extract<Awaited<X>, Typed>
			: never);

// Intersected with a parameter's type as a check. When it fails, the argument
// cannot have the property below, so the error message carries its name.
export type RequirementsMet<Ctx, R> = Ctx extends R
	? unknown
	: { "This chain's context is missing what the other chain requires": R };

// Intersected with the type of a chain that a chain without routes uses.
// An app or a plugin has `route`, so it cannot have the property below, and
// the error message carries its name.
export type WithoutRoutes<Other> = Other extends { route: unknown }
	? {
			"A chain cannot use an app or a plugin, whose routes would be lost": never;
		}
	: unknown;

/**
 * The return type of a builder's methods, as a function of the builder's new
 * type arguments. The composer's own kind returns a composer. A class built
 * on the composer has a kind that returns that class, so that every hook
 * method has the right return type.
 *
 * The fields are `unknown`, so that intersecting them with the real types
 * gives the real types. For the same reason, the classes have no
 * constraints on these type parameters. A constraint would have to be
 * repeated here with a conditional type, and the result would no longer be
 * the same type as the one that a subclass writes.
 */
export interface Kind {
	requires: unknown;
	provides: unknown;
	produced: unknown;
	type: unknown;
	// For `Resolved`, below.
	context: unknown;
	added: unknown;
	resolved: unknown;
}

/** The builder of kind `K` with these type arguments. */
export type Builder<K extends Kind, Requires, Provides, Produced> = (K & {
	requires: Requires;
	provides: Provides;
	produced: Produced;
})["type"];

/**
 * The type of a middleware's `next`, which runs what follows and returns the
 * response as it will be sent. With a type argument, it is the `next` of a
 * middleware that defines a key (`useDerive`), and takes the key's value.
 */
export type MiddlewareNext<Serialized, Value = never> = [Value] extends [never]
	? () => Awaitable<Given<Serialized>>
	: (value: Value) => Awaitable<Given<Serialized>>;

declare const GIVEN: unique symbol;

/**
 * The return type of a middleware's `next`: the response as it will be
 * sent, with a mark that exists only in the type. The mark keeps the
 * middleware's own responses apart from it. A typed response has the shape
 * of a serialized response. Without the mark, TypeScript would merge a typed
 * response that the middleware returns in one place (`fail(…)`) with the
 * response from `next` that it returns in another, and the typed response
 * would be missing from the routes' responses.
 */
export type Given<Serialized> = Serialized & { readonly [GIVEN]?: true };

/**
 * The typed responses that one step adds to a chain, as the kind resolves
 * them with the context at that step. The composer's own kind leaves them
 * unchanged. A kind can replace them. Bartok's HTTP kind replaces the
 * built-in errors with the responses of the error map in the context.
 */
export type Resolved<K extends Kind, Ctx, Added> = (K & {
	context: Ctx;
	added: Added;
})["resolved"];

/** The kind of the composer itself. */
export interface ComposerKind<Typed, Serialized> extends Kind {
	type: Composer<
		this["requires"],
		this["provides"],
		Typed,
		Serialized,
		this["produced"]
	>;
	resolved: this["added"];
}

export interface CreateHandlerOptions<Requires> {
	/**
	 * The keys of the context that the host passes in. With this option, the
	 * handler is prepared when it is created. Without it, the handler is
	 * prepared on the first request, from the keys of the context that it
	 * receives. A host that calls `prepare()` passes the keys itself, so an
	 * app rarely needs this option.
	 */
	baseKeys?: readonly (keyof Requires & string)[];
	/**
	 * Receives every error that did not become a response. Without this
	 * option, those errors go to the `onUnhandledError` of the adapter or of
	 * `serve()`. Without either, they are printed with `console.error`.
	 */
	onUnhandledError?: (error: unknown, ctx: Requires) => void;
}

export interface Handler<Requires, Serialized, Produced = never> {
	/** Runs the chain on a copy of `ctx`. The object passed in is not changed. */
	(ctx: Requires): Awaitable<Serialized>;
	/**
	 * Creates a context with every key already in place, each holding
	 * `undefined`. The host sets its own keys by name and passes the object to
	 * `run()`. This is the fastest way to run the handler. Requires the
	 * host's keys, from `prepare()` or from the `baseKeys` option, and throws
	 * without them.
	 */
	createContext(): Requires;
	/**
	 * Sets the keys of the context that the host passes in, so that
	 * `createContext()` can be used. An adapter calls it once, before the
	 * first request. Does nothing if the handler was already prepared.
	 */
	prepare(baseKeys: readonly (keyof Requires & string)[]): void;
	/**
	 * Runs the chain on a context that `createContext()` created. An adapter
	 * also passes its own `onUnhandledError`, if it has one. The run's errors
	 * go to it when the handler was created without one.
	 */
	run(
		ctx: Requires,
		onUnhandledError?: (error: unknown, ctx: Requires) => void,
	): Awaitable<Serialized>;
	/**
	 * The `onUnhandledError` that the handler was created with, if any. An
	 * adapter without its own reports errors to it.
	 */
	readonly onUnhandledError:
		((error: unknown, ctx: Requires) => void) | undefined;
	/**
	 * Every typed response that the handler can return. Exists only in the
	 * type, and is never set. Read it with `ProducedBy`.
	 */
	readonly "~produced"?: [Produced];
}

/** Every typed response a handler can return. */
export type ProducedBy<H> =
	H extends Handler<any, any, infer Produced> ? Produced : never;

// Set from inside the class, which alone can reach its private fields. For
// classes that are built on the composer; not part of the package's
// interface.

/** A chain's hooks. The array is the chain's own, not a copy. */
export let hooksOf: (
	composer: Composer<any, any, any, any, any, any>,
) => Hook[];

/** The response protocol that a chain was created with. */
export let protocolOf: <Typed, Serialized>(
	composer: Composer<any, any, Typed, Serialized, any, any>,
) => ResponseProtocol<Typed, Serialized>;

export class Composer<
	// The context this chain is run with
	Requires,
	// What this chain adds to the context
	Provides,
	Typed,
	Serialized,
	// Every typed response the chain can return so far
	Produced = never,
	// What the methods return: a composer, or a class built on it
	Self extends Kind = ComposerKind<Typed, Serialized>,
> {
	constructor(protocol: ResponseProtocol<Typed, Serialized>) {
		this.#protocol = protocol;
	}

	/**
	 * Runs before the handler. Returning a response skips the later hooks
	 * before the handler, and the handler itself.
	 */
	beforeHandler<R extends Awaitable<Typed | Serialized | Reroute | void>>(
		fn: (ctx: Context<Requires, Provides>) => R,
	): Builder<
		Self,
		Requires,
		Provides,
		| Produced
		| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<R>, Typed>>
	> {
		this.#brought(fn);
		this.#hooks.push({ type: BEFORE_HANDLER, fn, key: "", value: undefined });
		return this as any;
	}

	/**
	 * Adds a key to the context, with a value that is the same for every
	 * request.
	 */
	decorate<K extends string, V>(
		key: K,
		value: V,
	): Builder<Self, Requires, Define<Provides, K, V>, Produced> {
		this.#hooks.push({ type: DECORATE, fn: undefined, key, value });
		return this as any;
	}

	// A function that brings an entry of the meta has it set here, before
	// the function's own hook. Looked for once, when the chain is built.
	#brought(fn: unknown): void {
		const brought = (fn as { [BRINGS_META]?: unknown[] })[BRINGS_META];
		if (brought !== undefined) {
			for (const value of brought) {
				this.#hooks.push({ type: META, fn: undefined, key: "", value });
			}
		}
	}

	/**
	 * Sets a meta entry for the routes that come after it. See
	 * `defineMeta()`.
	 *
	 * When the entry is set more than once for a route, the last value wins.
	 * A function in place of a value receives the entry's current value (its
	 * default if nothing set the entry) and returns the new value. An entry
	 * whose value is itself a function must therefore be set with a function
	 * that returns it.
	 *
	 * A route's meta is fixed when the handler is created. A request to a
	 * route without meta pays nothing for the feature.
	 */
	meta<T, D extends T | undefined>(
		key: MetaKey<T, D>,
		value: NoInfer<T> | ((current: NoInfer<T> | D) => NoInfer<T>),
	): this {
		this.#hooks.push({
			type: META,
			fn: undefined,
			key: "",
			value: [key, value],
		});
		return this;
	}

	/**
	 * Runs once when an app's handler is created, with the routes that come
	 * after it, which are the routes that a `beforeHandler` in the same
	 * position would run for. In an app, the hook receives the routes that
	 * were added after it. In a group, or in an app that is used in another
	 * app, it receives only routes of that group or app. In a plugin, it
	 * receives the routes after the place where the plugin is used. In a
	 * chain that is given to a single route, it receives that route.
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
	 * routes after it also runs, and receives no routes. A hook in a chain
	 * that is turned into a handler by itself, without an app, does not run.
	 */
	onRoutesResolved(
		fn: (
			resolved: ResolvedRoutes<Requires, Provides, Typed, Serialized>,
		) => void,
	): this {
		this.#hooks.push({
			type: ON_ROUTES_RESOLVED,
			fn,
			key: "/",
			value: undefined,
		});
		return this;
	}

	/**
	 * Adds a key to the context, with a value that is computed for each
	 * request. Returning a response skips the later hooks before the handler,
	 * and the handler itself.
	 */
	derive<K extends string, V>(
		key: K,
		resolver: (ctx: Context<Requires, Provides>) => V,
	): Builder<
		Self,
		Requires,
		Define<Provides, K, Exclude<Awaited<V>, Typed | Serialized | Reroute>>,
		| Produced
		| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<V>, Typed>>
	> {
		this.#brought(resolver);
		this.#hooks.push({ type: DERIVE, fn: resolver, key, value: undefined });
		return this as any;
	}

	/**
	 * Narrows the type of a key that is already in the context. Unlike
	 * `derive()`, `refine()` cannot give the key an unrelated type, so it
	 * never requires a new context object.
	 */
	refine<
		K extends keyof Context<Requires, Provides> & string,
		V extends Awaitable<
			Context<Requires, Provides>[K] | Typed | Serialized | Reroute
		>,
	>(
		key: K,
		refiner: (ctx: Context<Requires, Provides>) => V,
	): Builder<
		Self,
		Requires,
		Define<Provides, K, Exclude<Awaited<V>, Typed | Serialized | Reroute>>,
		| Produced
		| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<V>, Typed>>
	> {
		this.#brought(refiner);
		this.#hooks.push({ type: REFINE, fn: refiner, key, value: undefined });
		return this as any;
	}

	/**
	 * Runs after the handler, on the typed response. The hook that was added
	 * last runs first. Can replace the response.
	 */
	afterHandler<R extends Awaitable<Typed | Serialized | void>>(
		fn: (response: Typed, ctx: Context<Requires, Provides>) => R,
	): Builder<
		Self,
		Requires,
		Provides,
		| Produced
		| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<R>, Typed>>
	> {
		this.#brought(fn);
		this.#hooks.push({ type: AFTER_HANDLER, fn, key: "", value: undefined });
		return this as any;
	}

	/**
	 * Catches an error that anything added after it throws, up to and
	 * including the `afterHandler` hooks. A response that it returns replaces
	 * the error. When it returns nothing, the error goes to the next
	 * `onError` hook.
	 */
	onError<R extends Awaitable<Typed | Serialized | void>>(
		fn: (error: unknown, ctx: Context<Requires, Provides>) => R,
	): Builder<
		Self,
		Requires,
		Provides,
		| Produced
		| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<R>, Typed>>
	> {
		this.#brought(fn);
		this.#hooks.push({ type: ON_ERROR, fn, key: "", value: undefined });
		return this as any;
	}

	/**
	 * Runs on the serialized response. The hook that was added last runs
	 * first. Can replace the response.
	 */
	afterSerialization(
		fn: (
			response: Serialized,
			ctx: Context<Requires, Provides>,
		) => Awaitable<Serialized | void>,
	): this {
		this.#hooks.push({
			type: AFTER_SERIALIZATION,
			fn,
			key: "",
			value: undefined,
		});
		return this;
	}

	/**
	 * Runs when a run of the chain ends, however it ends: with a response,
	 * with an error, or with `NO_MATCH` or a rewrite from a later hook or the
	 * handler, after which no other return-path hook runs. It is the place to
	 * release what a hook acquired. It does not receive how the run ended.
	 *
	 * It runs once for each run that reached its position, after every
	 * `afterSerialization` hook. The hook that was added last runs first. A
	 * request that moves on to another route runs the chain again, and that
	 * route starts when the cleanups are done. The hook therefore belongs to
	 * one run of the chain, not to the request. Do not release here what is
	 * kept for the whole request.
	 *
	 * An error that it throws is reported as an unhandled error, and changes
	 * nothing else.
	 */
	onCleanup(fn: (ctx: Context<Requires, Provides>) => Awaitable<void>): this {
		this.#hooks.push({ type: ON_CLEANUP, fn, key: "", value: undefined });
		return this;
	}

	/**
	 * Wraps the rest of the chain. Runs before the handler, and returns the
	 * return-path hooks, which share its variables through the closure. Can
	 * return a response instead, which skips the later hooks before the
	 * handler, and the handler itself.
	 */
	wrap<
		R extends Awaitable<
			WrapHooks<Typed, Serialized> | Typed | Serialized | Reroute | void
		>,
	>(
		fn: (ctx: Context<Requires, Provides>) => R,
	): Builder<
		Self,
		Requires,
		Provides,
		| Produced
		| Resolved<
				Self,
				Context<Requires, Provides>,
				WrapProduced<Awaited<R>, Typed>
		  >
	> {
		this.#brought(fn);
		this.#hooks.push({ type: WRAP, fn, key: "", value: undefined });
		return this as any;
	}

	/**
	 * Adds a key, as `derive()` does, with return-path hooks. The resolver
	 * returns `{ value, ...hooks }`, or a response, which skips the later
	 * hooks before the handler, and the handler itself. Through the closure,
	 * the hooks have the context as it was before the key was defined.
	 */
	wrapDerive<
		K extends string,
		R extends Awaitable<
			WrapValueHooks<unknown, Typed, Serialized> | Typed | Serialized | Reroute
		>,
	>(
		key: K,
		resolver: (ctx: Context<Requires, Provides>) => R,
	): Builder<
		Self,
		Requires,
		Define<Provides, K, WrapValue<Awaited<R>, Typed, Serialized>>,
		| Produced
		| Resolved<
				Self,
				Context<Requires, Provides>,
				WrapProduced<Awaited<R>, Typed>
		  >
	> {
		this.#brought(resolver);
		this.#hooks.push({
			type: WRAP_DERIVE,
			fn: resolver,
			key,
			value: undefined,
		});
		return this as any;
	}

	/**
	 * Narrows the type of a key, as `refine()` does, with return-path hooks.
	 * The refiner returns `{ value, ...hooks }`, or a response, which skips
	 * the later hooks before the handler, and the handler itself.
	 */
	wrapRefine<
		K extends keyof Context<Requires, Provides> & string,
		R extends Awaitable<
			| WrapValueHooks<Context<Requires, Provides>[K], Typed, Serialized>
			| Typed
			| Serialized
			| Reroute
		>,
	>(
		key: K,
		refiner: (ctx: Context<Requires, Provides>) => R,
	): Builder<
		Self,
		Requires,
		Define<Provides, K, WrapValue<Awaited<R>, Typed, Serialized>>,
		| Produced
		| Resolved<
				Self,
				Context<Requires, Provides>,
				WrapProduced<Awaited<R>, Typed>
		  >
	> {
		this.#brought(refiner);
		this.#hooks.push({
			type: WRAP_REFINE,
			fn: refiner,
			key,
			value: undefined,
		});
		return this as any;
	}

	/**
	 * Adds a middleware: a function that wraps everything that comes after
	 * it, for work that has to happen inside another library's callback (a
	 * transaction, a span, an `AsyncLocalStorage` store). Where a hook is
	 * enough, a hook costs less.
	 *
	 * `next()` runs what follows: the later hooks that run before the
	 * handler, the handler, every `afterHandler` and `onError` hook of the
	 * chain, serialization, and the `afterSerialization` hooks that were
	 * added after the middleware. It returns the response as it will be
	 * sent, and only returns a promise when something that it ran returned
	 * one. The middleware's return value goes on to the `afterSerialization`
	 * hooks that were added before it. It can be the response that `next()`
	 * returned, or another response. If the middleware does not call
	 * `next()`, its return value is the response, as with `beforeHandler`.
	 *
	 * A middleware that has a value for the context is passed to
	 * `useDerive`.
	 *
	 * When the route declines (`NO_MATCH`, `rewrite()`), `next()` rejects
	 * with `DECLINED`. The request moves on to another route when the
	 * middleware has returned, whatever it returns or throws. `current()`
	 * returns the context at the point that the run has reached, with what
	 * later hooks added to it.
	 */
	use<R extends Awaitable<Typed | Serialized>>(
		middleware: (
			ctx: Context<Requires, Provides>,
			next: () => Awaitable<Given<Serialized>>,
			current: () => Context<Requires, Provides>,
		) => R,
	): Builder<
		Self,
		Requires,
		Provides,
		| Produced
		| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<R>, Typed>>
	>;
	/**
	 * Appends another chain's hooks as they are now. Changing `other`
	 * afterwards does not affect this chain.
	 *
	 * The other chain must also be a chain without routes. An app or a
	 * plugin is a type error, and throws, because its routes would be lost
	 * here, and so would the separation between its hooks and the hooks of
	 * the chain that uses it. Use an app or a plugin in an app or in a
	 * plugin.
	 */
	use<
		R extends object,
		P extends object,
		OtherProduced extends Typed,
		Other extends Composer<R, P, Typed, Serialized, OtherProduced, any>,
	>(
		other: Other &
			Composer<R, P, Typed, Serialized, OtherProduced, any> &
			RequirementsMet<Context<Requires, Provides>, R> &
			WithoutRoutes<Other>,
	): Builder<
		Self,
		Requires,
		Extended<Provides, P>,
		Produced | Resolved<Self, Context<Requires, Provides>, OtherProduced>
	>;
	use(
		other:
			| Composer<any, any, Typed, Serialized, any, any>
			| ((...args: any[]) => unknown),
	): any {
		if (typeof other === "function") {
			this.#brought(other);
			this.#hooks.push({
				type: MIDDLEWARE,
				fn: other,
				key: "",
				value: undefined,
			});
			return this;
		}
		// A class built on the composer takes its own kind before it comes
		// here, so this is a chain without routes that was given one with.
		if ("route" in other) {
			throw new TypeError(
				"A chain cannot use an app or a plugin: its routes would be lost. Use it in an app or in a plugin",
			);
		}
		// A route hook is in a new place here, with routes of its own.
		for (const hook of other.#hooks) {
			this.#hooks.push(hook.type === ON_ROUTES_RESOLVED ? { ...hook } : hook);
		}
		return this as any;
	}

	/**
	 * Adds a key to the context with a middleware (see `use`), for a value
	 * that only exists inside another library's callback. The middleware
	 * passes the value to `next`, and everything that follows has it under
	 * the key.
	 *
	 * ```ts
	 * app.useDerive("tx", (ctx, next: Next<Tx>) =>
	 * 	db.transaction((tx) => next(tx)),
	 * );
	 * ```
	 *
	 * The value's type must be given on `next`, or as type arguments
	 * (`useDerive<"tx", Tx>(…)`), because TypeScript cannot infer it from the
	 * call. Everything else is as for a middleware of `use`.
	 *
	 * It is a middleware followed by a `derive` that returns the value that
	 * `next` received. The value is therefore treated as a `derive`'s return
	 * value: a key that already exists is defined again, a promise is
	 * awaited, and a response skips the handler, as it does from a `derive`.
	 */
	useDerive<
		K extends string,
		V = never,
		R extends Awaitable<Typed | Serialized> = Awaitable<Serialized>,
	>(
		key: K,
		middleware: (
			ctx: Context<Requires, Provides>,
			next: (value: V) => Awaitable<Given<Serialized>>,
			current: () => Context<Requires, Provides>,
		) => R,
	): Builder<
		Self,
		Requires,
		Define<Provides, K, Exclude<Awaited<V>, Typed | Serialized | Reroute>>,
		| Produced
		| Resolved<
				Self,
				Context<Requires, Provides>,
				Extract<Awaited<R> | Awaited<V>, Typed>
		  >
	> {
		// In the runner's way in, a middleware that defines a key would be
		// paid for by every request (measured: some 3 ns of 172). As two
		// hooks it costs nobody else anything, and the plan of the contexts
		// knows the key as it knows any.
		const handed: Handed = { value: undefined };
		this.#brought(middleware);
		this.#hooks.push(
			{ type: MIDDLEWARE, fn: middleware, key: "", value: handed },
			{
				type: DERIVE,
				fn: () => {
					const value = handed.value;
					handed.value = undefined;
					return value;
				},
				key,
				value: undefined,
			},
		);
		return this as any;
	}

	/** Returns an independent copy of this chain. */
	fork(): Builder<Self, Requires, Provides, Produced> {
		const copy = new Composer<Requires, Provides, Typed, Serialized, Produced>(
			this.#protocol,
		);
		copy.#hooks = this.#hooks.slice();
		return copy;
	}

	createHandler<H extends Awaitable<Typed | Serialized>>(
		handler: (ctx: Context<Requires, Provides>) => H,
		options: CreateHandlerOptions<Requires> = {},
	): Handler<
		Requires,
		Serialized,
		| Produced
		| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<H>, Typed>>
	> {
		const protocol = this.#protocol;
		const hooks: Hook[] = [
			...this.#hooks,
			{ type: BEFORE_HANDLER, fn: handler, key: "", value: undefined },
		];
		const own = options.onUnhandledError;
		const onUnhandledError = own ?? printError;

		let plan = options.baseKeys && compile(hooks, options.baseKeys);

		const result = ((base: Requires) => {
			plan ??= compile(hooks, Object.keys(base as object));
			return run(
				plan,
				protocol,
				onUnhandledError,
				Object.assign({ ...plan.template }, base),
			);
		}) as Handler<
			Requires,
			Serialized,
			| Produced
			| Resolved<Self, Context<Requires, Provides>, Extract<Awaited<H>, Typed>>
		>;

		result.createContext = () => {
			if (!plan) {
				throw new Error(
					"createContext() needs prepare() or the baseKeys option",
				);
			}

			return { ...plan.template } as Requires;
		};

		result.prepare = (baseKeys) => {
			plan ??= compile(hooks, baseKeys);
		};

		result.run = (ctx, fallback) =>
			run(plan!, protocol, own ?? fallback ?? printError, ctx);

		// The interface says that it is not to be set, which is for others.
		(result as { onUnhandledError: typeof own }).onUnhandledError = own;

		return result;
	}

	#protocol: ResponseProtocol<Typed, Serialized>;
	#hooks: Hook[] = [];

	static {
		hooksOf = (composer) => composer.#hooks;
		protocolOf = (composer) => composer.#protocol;
	}
}

// What follows up to `defineComposer` is for classes that are built on the
// composer. It is not part of the package's interface.

/** Creates the hook that runs a handler, as the last hook of a chain. */
export function handlerHook(handler: (ctx: any) => unknown): Hook {
	return { type: BEFORE_HANDLER, fn: handler, key: "", value: undefined };
}

/**
 * Returns the function that starts a chain with a response protocol:
 *
 * ```ts
 * const chain = defineComposer(protocol);
 * const withUser = chain<{ request: Request }>().derive(...);
 * ```
 *
 * `Base` is the context that a chain requires when it is started without a
 * type argument.
 */
export function defineComposer<
	Typed,
	Serialized,
	K extends Kind = ComposerKind<Typed, Serialized>,
	Base extends object = {},
>(
	protocol: ResponseProtocol<Typed, Serialized>,
): <Requires extends object = Base>() => Composer<
	Requires,
	{},
	Typed,
	Serialized,
	never,
	K
> {
	return () => new Composer(protocol);
}

const BEFORE_HANDLER = 0;
const DECORATE = 1;
const DERIVE = 2;
const REFINE = 3;
const AFTER_HANDLER = 4;
const ON_ERROR = 5;
const AFTER_SERIALIZATION = 6;
const ON_CLEANUP = 7;
// Never among the entries of a plan: it is settled when the plan is made.
export const META = 8;
// Neither: it runs when the handler of an app is made. Its key is the
// prefix that the place where it was added is under.
export const ON_ROUTES_RESOLVED = 9;
// The types that return per-request hooks come last, so that one comparison
// (`type >= WRAP`) finds them.
const WRAP = 10;
const WRAP_DERIVE = 11;
const WRAP_REFINE = 12;
// Above `WRAP`, so it has a slot of its own: the first of a chain keeps
// there what a run knows of them all.
const MIDDLEWARE = 13;

/**
 * The error that a middleware's `next()` rejects with when the route
 * declines. The request moves on to another route when the middleware has
 * returned, whatever the middleware does with the error.
 */
export const DECLINED: Error = new Error(
	"The route declined: the request goes on to another route",
);

const NO_VALUE = "wrapDerive and wrapRefine must return a value or a response";
const NOWHERE = " was returned where there are no other routes to try";

function notAResponse(value: unknown): string {
	const what =
		value === null
			? "null"
			: Array.isArray(value)
				? "an array"
				: typeof value === "object"
					? "an object"
					: typeof value === "function"
						? "a function"
						: `a ${typeof value}`;
	return `A handler returned ${what}, which is not a response. To send a value as JSON, return json(value).`;
}

/**
 * A hook as a chain stores it. Every hook has the same shape, whatever its
 * type.
 */
export interface Hook {
	type: number;
	fn: ((...args: any[]) => any) | undefined;
	key: string;
	value: unknown;
}

// A hook prepared for one handler.
interface Entry extends Hook {
	// DECORATE, DERIVE and WRAP_DERIVE: whether this step starts a new context.
	copy: boolean;
	// AFTER_SERIALIZATION and ON_CLEANUP: index of the context the hook sees.
	// WRAP and its variants: index of the slot holding the hooks it returned.
	index: number;
}

/** The hooks of one handler, prepared for a known set of context keys. */
export interface Plan {
	entries: Entry[];
	// Has every key the chain can define, so that a context never changes
	// shape after it is created.
	template: Record<string, unknown>;
	wrapCount: number;
	// The slot of the first middleware, where a run keeps what it knows of
	// them all, or -1.
	middlewareSlot: number;
	// Whether a hook of the chain is a cleanup. The hooks that a `wrap`
	// returns are not known before they run.
	cleanups: boolean;
}

// The meta that hooks set, in their order, or nothing when they set none.
function metaOf(hooks: Hook[]): Map<MetaKey<any, any>, unknown> | undefined {
	let meta: Map<MetaKey<any, any>, unknown> | undefined;
	for (const hook of hooks) {
		if (hook.type !== META) continue;
		const [key, value] = hook.value as [MetaKey<any, any>, unknown];
		meta ??= new Map();
		meta.set(
			key,
			typeof value === "function"
				? (value as (current: unknown) => unknown)(
						meta.has(key) ? meta.get(key) : key.default,
					)
				: value,
		);
	}
	return meta;
}

/**
 * Creates a route as a route hook receives it, with the route's meta, so
 * that a meta entry can read it.
 */
export function resolvedRoute(
	method: string,
	pattern: string,
	prefix: string,
	generated: boolean,
	aliasOf: string | undefined,
	hooks: Hook[],
): ResolvedRoute {
	const route: ResolvedRoute & { [META_OF]?: unknown } = {
		method,
		pattern,
		prefix,
		generated,
		aliasOf,
	};
	const meta = metaOf(hooks);
	if (meta) route[META_OF] = meta;
	return Object.freeze(route);
}

/** Prepares hooks for a context that starts with `baseKeys`. */
export function compile(hooks: Hook[], baseKeys: readonly string[]): Plan {
	const base = new Set(baseKeys);
	const keys = new Set(baseKeys);
	const meta = metaOf(hooks);
	const entries: Entry[] = [];
	let depth = 0;
	let wrapCount = 0;
	let middlewareSlot = -1;
	let cleanups = false;
	// Whether any hook was given the current context since it was created.
	// Such a hook may still hold it, in a closure or for its return path, so
	// a key it was typed with must not change under it. Only `decorate` takes
	// no context.
	let received = false;

	for (const hook of hooks) {
		if (hook.type === META || hook.type === ON_ROUTES_RESOLVED) continue;

		let copy = false;
		let index = hook.type >= WRAP ? wrapCount++ : 0;
		// The end of a run looks for what a middleware left behind only
		// where it looks for cleanups.
		if (hook.type === MIDDLEWARE) {
			if (middlewareSlot < 0) middlewareSlot = index;
			cleanups = true;
		}

		switch (hook.type) {
			case DECORATE:
			case DERIVE:
			case WRAP_DERIVE:
				// The first context is also what the handler for unhandled errors
				// receives, typed as the host's context. So the host's keys are
				// never redefined in it, whether a hook received it or not.
				if (
					keys.has(hook.key) &&
					(received || (depth === 0 && base.has(hook.key)))
				) {
					// A resolver is given the old context, so nothing has
					// received the new one yet.
					copy = true;
					received = false;
					depth++;
				} else if (hook.type !== DECORATE) {
					received = true;
				}
				keys.add(hook.key);
				break;
			case ON_CLEANUP:
				cleanups = true;
			// Falls through.
			case AFTER_SERIALIZATION:
				received = true;
				index = depth;
				break;
			default:
				received = true;
		}

		entries.push({ ...hook, copy, index });
	}

	// Created by JSON.parse so that no key is ever added by a keyed store. V8
	// switches an object that gains many keys that way to dictionary mode,
	// which makes every later access several times slower.
	const template = JSON.parse(
		`{${[...keys].map((key) => `${JSON.stringify(key)}:null`).join(",")}}`,
	) as Record<string, unknown>;
	for (const key of keys) template[key] = undefined;
	// Copied along with the keys when a context is made from the template,
	// or from another context.
	if (meta) (template as { [META_OF]?: unknown })[META_OF] = meta;

	return { entries, template, wrapCount, cleanups, middlewareSlot };
}

const NO_WRAPS: undefined[] = [];

// What a middleware that defines a key (`useDerive`) gave its `next`, on
// its way to the `derive` that comes after it and takes it in the same
// turn: nothing can come between the two, so one of these serves every
// request.
interface Handed {
	value: unknown;
}

// What a run knows of its middleware.
interface MiddlewareState {
	// How many of them have not ended.
	pending: number;
	// A decline that waits for them to end, and the entry that declined.
	rerouted: Rerouted | undefined;
	at: number;
	// What one of them did not wait for, and is still running.
	late: PromiseLike<unknown> | undefined;
}

/** Prints an error with `console.error`: the default `onUnhandledError`. */
export const printError = (error: unknown): void => {
	console.error(error);
};

/**
 * Runs a plan on a context that was created from its template. Stays
 * synchronous until a hook returns a promise.
 */
export function run<Typed, Serialized>(
	plan: Plan,
	protocol: ResponseProtocol<Typed, Serialized>,
	onUnhandledError: (error: unknown, ctx: any) => void,
	ctx: any,
	// What answers when the plan declines with `NO_MATCH` or with a
	// rewrite, and what it is given besides the plan: `state`, and the path
	// of a rewrite, and what this run reports to. Without it, both are an
	// error.
	decline?: (
		plan: Plan,
		state: any,
		target: string | undefined,
		onUnhandledError: (error: unknown, ctx: any) => void,
	) => Awaitable<Serialized>,
	state?: unknown,
): Awaitable<Serialized> {
	const entries = plan.entries;
	const ctxs: any[] = [ctx];
	const wraps: (WrapHooks<Typed, Serialized> | undefined)[] =
		plan.wrapCount === 0 ? NO_WRAPS : new Array(plan.wrapCount);
	let depth = 0;
	let activeCtx = ctx;
	let response: Typed | undefined;
	let error: unknown;
	let hasError = false;
	// Entries before this index were entered. Their return-path hooks run.
	let reached = entries.length;
	// Whether a cleanup is known to be among them.
	let cleanups = plan.cleanups;

	const report = (e: unknown): void => {
		// Nothing is wrong with the server when a client has left.
		if (protocol.expected?.(e, ctx)) return;
		try {
			onUnhandledError(e, ctx);
		} catch {
			// Nothing sensible is left to do with an error from the reporter.
		}
	};

	// A hook at index `i` returned a response.
	const stop = (
		value: Typed | Serialized | Reroute | Rerouted,
		i: number,
	): Awaitable<Serialized> => {
		if (value instanceof Rerouted) {
			// The hooks that were entered are left as they are: for this
			// request the plan is as if it had not run.
			if (decline === undefined) {
				return fail(
					new Error(
						(value.path === undefined ? "NO_MATCH" : "rewrite()") + NOWHERE,
					),
					i,
				);
			}
			// The middleware around this place ends first. And what was
			// left behind by one goes nowhere.
			if (plan.middlewareSlot >= 0) {
				const mw = wraps[plan.middlewareSlot] as MiddlewareState | undefined;
				if (mw !== undefined && (mw.pending !== 0 || mw.late !== undefined)) {
					reached = i;
					if (mw.late === undefined) {
						mw.rerouted = value;
						mw.at = i;
					}
					return Promise.reject(DECLINED) as any;
				}
			}
			// Their cleanups are the exception, and what goes on waits for
			// them: the next route runs the same hooks of the chain again.
			const target = value.path;
			return plan.cleanups || plan.wrapCount !== 0
				? cleanUp(entries, ctxs, wraps, report, i - 1, undefined, () =>
						decline(plan, state, target, onUnhandledError),
					)
				: decline(plan, state, target, onUnhandledError);
		}
		reached = i;
		if (!protocol.isTyped(value)) {
			// A value that is no response at all, which plain JavaScript and
			// an `any` let through: said here, where it is known what was
			// returned, and not by whatever reads its headers first.
			if (!protocol.isSerialized(value)) {
				return fail(new TypeError(notAResponse(value)), i);
			}
			return runSerialized(i - 1, value);
		}
		response = value;
		return goBackward(i - 1);
	};

	// A hook at index `i` threw.
	const fail = (e: unknown, i: number): Awaitable<Serialized> => {
		reached = i;
		error = e;
		hasError = true;
		return goBackward(i - 1);
	};

	const goForward = (i: number): Awaitable<Serialized> => {
		while (i < entries.length) {
			const entry = entries[i]!;
			switch (entry.type) {
				case BEFORE_HANDLER: {
					let r: Typed | Serialized | void;
					try {
						r = entry.fn!(activeCtx);
					} catch (e) {
						return fail(e, i);
					}
					if (typeof (r as Thenable)?.then === "function") {
						const ci = i;
						return Promise.resolve(r as any).then(
							(v) => (v === undefined ? goForward(ci + 1) : stop(v, ci)),
							(e) => fail(e, ci),
						);
					}
					if (r !== undefined) return stop(r, i);
					break;
				}
				case DECORATE: {
					if (entry.copy) {
						activeCtx = { ...activeCtx };
						ctxs.push(activeCtx);
						depth++;
					}
					activeCtx[entry.key] = entry.value;
					break;
				}
				case DERIVE:
				case REFINE: {
					let r: unknown;
					try {
						r = entry.fn!(activeCtx);
					} catch (e) {
						return fail(e, i);
					}
					if (typeof (r as Thenable)?.then === "function") {
						const ci = i;
						return Promise.resolve(r as any).then(
							(v) => {
								if (
									protocol.isTyped(v) ||
									protocol.isSerialized(v) ||
									v instanceof Rerouted
								) {
									return stop(v, ci);
								}
								if (entry.copy) {
									activeCtx = { ...activeCtx };
									ctxs.push(activeCtx);
									depth++;
								}
								activeCtx[entry.key] = v;
								return goForward(ci + 1);
							},
							(e) => fail(e, ci),
						);
					}
					if (
						protocol.isTyped(r) ||
						protocol.isSerialized(r) ||
						r instanceof Rerouted
					) {
						return stop(r as Typed | Serialized | Reroute, i);
					}
					if (entry.copy) {
						activeCtx = { ...activeCtx };
						ctxs.push(activeCtx);
						depth++;
					}
					activeCtx[entry.key] = r;
					break;
				}
				case WRAP: {
					let r: WrapHooks<Typed, Serialized> | Typed | Serialized | void;
					try {
						r = entry.fn!(activeCtx);
					} catch (e) {
						return fail(e, i);
					}
					if (typeof (r as Thenable)?.then === "function") {
						const ci = i;
						return Promise.resolve(r as any).then(
							(v) => {
								if (v !== undefined && v !== null) {
									if (
										protocol.isTyped(v) ||
										protocol.isSerialized(v) ||
										(v as unknown) instanceof Rerouted
									) {
										return stop(v as Typed | Serialized | Reroute, ci);
									}
									wraps[entry.index] = v;
								}
								return goForward(ci + 1);
							},
							(e) => fail(e, ci),
						);
					}
					if (r !== undefined && r !== null) {
						if (
							protocol.isTyped(r) ||
							protocol.isSerialized(r) ||
							(r as unknown) instanceof Rerouted
						) {
							return stop(r as Typed | Serialized | Reroute, i);
						}
						wraps[entry.index] = r;
					}
					break;
				}
				case WRAP_DERIVE:
				case WRAP_REFINE: {
					let r: any;
					try {
						r = entry.fn!(activeCtx);
					} catch (e) {
						return fail(e, i);
					}
					if (typeof (r as Thenable)?.then === "function") {
						const ci = i;
						return Promise.resolve(r as any).then(
							(v) => {
								if (
									protocol.isTyped(v) ||
									protocol.isSerialized(v) ||
									v instanceof Rerouted
								) {
									return stop(v, ci);
								}
								if (v === undefined || v === null) {
									return fail(new Error(NO_VALUE), ci);
								}
								if (entry.copy) {
									activeCtx = { ...activeCtx };
									ctxs.push(activeCtx);
									depth++;
								}
								activeCtx[entry.key] = v.value;
								wraps[entry.index] = v;
								return goForward(ci + 1);
							},
							(e) => fail(e, ci),
						);
					}
					if (
						protocol.isTyped(r) ||
						protocol.isSerialized(r) ||
						r instanceof Rerouted
					) {
						return stop(r, i);
					}
					if (r === undefined || r === null) {
						return fail(new Error(NO_VALUE), i);
					}
					if (entry.copy) {
						activeCtx = { ...activeCtx };
						ctxs.push(activeCtx);
						depth++;
					}
					activeCtx[entry.key] = r.value;
					wraps[entry.index] = r;
					break;
				}
				// The last case, and values alone: a closure that is made
				// here is paid for by every request (measured).
				case MIDDLEWARE:
					return runMiddleware(
						entry.fn!,
						entry.value as Handed | undefined,
						i,
						wraps,
						plan.middlewareSlot,
						activeCtx,
						ctxs,
						protocol,
						ctx,
						goForward,
						stop,
						fail,
						runSerialized,
						report,
					);
			}
			i++;
		}

		return fail(new Error("The handler did not return a response"), i);
	};

	// The typed response phase. Ends early when a hook returns a serialized
	// response: the hooks further out are skipped.
	const goBackward = (j: number): Awaitable<Serialized> => {
		while (j >= 0) {
			const entry = entries[j]!;
			switch (entry.type) {
				case AFTER_HANDLER: {
					if (hasError) break;
					let r: Typed | Serialized | void;
					try {
						r = entry.fn!(response, activeCtx);
					} catch (e) {
						error = e;
						hasError = true;
						response = undefined;
						break;
					}
					if (typeof (r as Thenable)?.then === "function") {
						const cj = j;
						return Promise.resolve(r as any).then(
							(v) => {
								if (v !== undefined) {
									if (!protocol.isTyped(v)) {
										return runSerialized(reached - 1, v);
									}
									response = v;
								}
								return goBackward(cj - 1);
							},
							(e) => {
								error = e;
								hasError = true;
								response = undefined;
								return goBackward(cj - 1);
							},
						);
					}
					if (r !== undefined) {
						if (!protocol.isTyped(r)) {
							return runSerialized(reached - 1, r);
						}
						response = r;
					}
					break;
				}
				case ON_ERROR: {
					if (!hasError) break;
					let r: Typed | Serialized | void;
					try {
						r = entry.fn!(error, activeCtx);
					} catch (e) {
						error = e;
						break;
					}
					if (typeof (r as Thenable)?.then === "function") {
						const cj = j;
						return Promise.resolve(r as any).then(
							(v) => {
								if (v !== undefined) {
									hasError = false;
									error = undefined;
									if (!protocol.isTyped(v)) {
										return runSerialized(reached - 1, v);
									}
									response = v;
								}
								return goBackward(cj - 1);
							},
							(e) => {
								error = e;
								return goBackward(cj - 1);
							},
						);
					}
					if (r !== undefined) {
						hasError = false;
						error = undefined;
						if (!protocol.isTyped(r)) {
							return runSerialized(reached - 1, r);
						}
						response = r;
					}
					break;
				}
				case WRAP:
				case WRAP_DERIVE:
				case WRAP_REFINE: {
					// Before the hooks run, because an asynchronous hook continues
					// from the next entry. The hooks themselves take no context.
					if (entry.copy) {
						depth--;
						activeCtx = ctxs[depth];
					}
					const hooks = wraps[entry.index];
					if (!hooks) break;
					if (!hasError && hooks.afterHandler) {
						let r: Typed | Serialized | void;
						try {
							r = hooks.afterHandler(response as Typed) as typeof r;
						} catch (e) {
							error = e;
							hasError = true;
							response = undefined;
							break;
						}
						if (typeof (r as Thenable)?.then === "function") {
							const cj = j;
							return Promise.resolve(r as any).then(
								(v) => {
									if (v !== undefined) {
										if (!protocol.isTyped(v)) {
											return runSerialized(reached - 1, v);
										}
										response = v;
									}
									return goBackward(cj - 1);
								},
								(e) => {
									error = e;
									hasError = true;
									response = undefined;
									return goBackward(cj - 1);
								},
							);
						}
						if (r !== undefined) {
							if (!protocol.isTyped(r)) {
								return runSerialized(reached - 1, r);
							}
							response = r;
						}
					} else if (hasError && hooks.onError) {
						let r: Typed | Serialized | void;
						try {
							r = hooks.onError(error) as typeof r;
						} catch (e) {
							error = e;
							break;
						}
						if (typeof (r as Thenable)?.then === "function") {
							const cj = j;
							return Promise.resolve(r as any).then(
								(v) => {
									if (v !== undefined) {
										hasError = false;
										error = undefined;
										if (!protocol.isTyped(v)) {
											return runSerialized(reached - 1, v);
										}
										response = v;
									}
									return goBackward(cj - 1);
								},
								(e) => {
									error = e;
									return goBackward(cj - 1);
								},
							);
						}
						if (r !== undefined) {
							hasError = false;
							error = undefined;
							if (!protocol.isTyped(r)) {
								return runSerialized(reached - 1, r);
							}
							response = r;
						}
					}
					break;
				}
				case DECORATE:
				case DERIVE: {
					// Back to the context the hooks further out were given.
					if (entry.copy) {
						depth--;
						activeCtx = ctxs[depth];
					}
					break;
				}
			}
			j--;
		}

		return serialize();
	};

	const serialize = (): Awaitable<Serialized> => {
		if (hasError) {
			report(error);
			return runSerialized(
				reached - 1,
				protocol.createErrorResponse(error, ctx),
			);
		}

		let r: Serialized;
		try {
			r = protocol.serialize(response as Typed, ctx) as typeof r;
		} catch (e) {
			report(e);
			return runSerialized(reached - 1, protocol.createErrorResponse(e, ctx));
		}
		if (typeof (r as Thenable)?.then === "function") {
			return Promise.resolve(r as any).then(
				(v) => runSerialized(reached - 1, v),
				(e) => {
					report(e);
					return runSerialized(
						reached - 1,
						protocol.createErrorResponse(e, ctx),
					);
				},
			);
		}
		return runSerialized(reached - 1, r);
	};

	// The response that the hooks of the serialized phase were last given,
	// which the protocol was asked to make changeable.
	let given: Serialized | undefined;

	// The serialized response phase. A hook that throws turns the response
	// into the bare error response, which still goes through the hooks
	// further out.
	const runSerialized = (
		i: number,
		serialized: Serialized,
	): Awaitable<Serialized> => {
		while (i >= 0) {
			const entry = entries[i]!;
			if (entry.type === AFTER_SERIALIZATION) {
				if (serialized !== given && protocol.changeable) {
					serialized = given = protocol.changeable(serialized);
				}
				let r: Serialized | void;
				try {
					r = entry.fn!(serialized, ctxs[entry.index]);
				} catch (e) {
					report(e);
					serialized = protocol.createErrorResponse(e, ctx);
					i--;
					continue;
				}
				if (typeof (r as Thenable)?.then === "function") {
					const ci = i;
					const current = serialized;
					return Promise.resolve(r as any).then(
						(v) => runSerialized(ci - 1, v === undefined ? current : v),
						(e) => {
							report(e);
							return runSerialized(
								ci - 1,
								protocol.createErrorResponse(e, ctx),
							);
						},
					);
				}
				if (r !== undefined) serialized = r;
			} else if (entry.type >= WRAP) {
				// The round is back at a middleware: this is what its
				// `next()` gives.
				if (entry.type === MIDDLEWARE) return serialized;
				const hooks = wraps[entry.index];
				if (hooks?.onCleanup) cleanups = true;
				if (hooks?.afterSerialization) {
					if (serialized !== given && protocol.changeable) {
						serialized = given = protocol.changeable(serialized);
					}
					let r: Serialized | void;
					try {
						r = hooks.afterSerialization(serialized) as typeof r;
					} catch (e) {
						report(e);
						serialized = protocol.createErrorResponse(e, ctx);
						i--;
						continue;
					}
					if (typeof (r as Thenable)?.then === "function") {
						const ci = i;
						const current = serialized;
						return Promise.resolve(r as any).then(
							(v) => runSerialized(ci - 1, v === undefined ? current : v),
							(e) => {
								report(e);
								return runSerialized(
									ci - 1,
									protocol.createErrorResponse(e, ctx),
								);
							},
						);
					}
					if (r !== undefined) serialized = r;
				}
			}
			i--;
		}

		// What a middleware left behind is still running: the response
		// does not wait for it, and the cleanups do.
		if (cleanups && plan.middlewareSlot >= 0) {
			const late = (wraps[plan.middlewareSlot] as MiddlewareState | undefined)
				?.late;
			if (late !== undefined) {
				return cleanUpLater(
					late,
					entries,
					ctxs,
					wraps,
					report,
					() => reached - 1,
					serialized,
				);
			}
		}

		return cleanups
			? cleanUp(
					entries,
					ctxs,
					wraps,
					report,
					reached - 1,
					serialized,
					undefined,
				)
			: serialized;
	};

	return goForward(0);
}

// The cleanups of a run whose middleware did not wait.
function cleanUpLater<Serialized>(
	late: PromiseLike<unknown>,
	entries: Entry[],
	ctxs: any[],
	wraps: any[],
	report: (e: unknown) => void,
	last: () => number,
	serialized: Serialized,
): Serialized {
	const end = (): void => {
		void cleanUp(entries, ctxs, wraps, report, last(), undefined, undefined);
	};
	late.then(end, end);
	return serialized;
}

// A middleware that was reached. Not in `goForward`, and not a closure of
// `run`: either is paid for by every request, also by the ones without a
// middleware (measured: 8 ns and 12 ns of 175).
function runMiddleware<Typed, Serialized>(
	fn: (...args: any[]) => any,
	// Where one that defines a key (`useDerive`) leaves the value.
	handed: Handed | undefined,
	i: number,
	wraps: unknown[],
	slot: number,
	ctxNow: unknown,
	ctxs: unknown[],
	protocol: ResponseProtocol<Typed, Serialized>,
	ctx: unknown,
	goForward: (i: number) => Awaitable<Serialized>,
	stop: (value: any, i: number) => Awaitable<Serialized>,
	fail: (e: unknown, i: number) => Awaitable<Serialized>,
	runSerialized: (i: number, serialized: Serialized) => Awaitable<Serialized>,
	report: (e: unknown) => void,
): Awaitable<Serialized> {
	// The context that the run has got to: the last one that was made. A
	// key that is defined again makes another.
	const current = (): unknown => ctxs[ctxs.length - 1];
	// What the run knows of its middleware, in the slot of the first.
	const mw = (wraps[slot] ??= {
		pending: 0,
		rerouted: undefined,
		at: 0,
		late: undefined,
	}) as MiddlewareState;
	let called = false;
	// The function has returned or thrown.
	let ended = false;
	let settled = false;
	let inner: PromiseLike<Serialized> | undefined;
	let gave: Serialized | undefined;

	const next = (value?: unknown): Awaitable<Serialized> => {
		if (called) {
			throw new TypeError("next() of a middleware was called twice");
		}
		// The run was answered without what follows, and its cleanups are
		// done: what started now would be cleaned up by nobody.
		if (ended) {
			throw new TypeError(
				"next() of a middleware was called after the middleware had ended",
			);
		}
		called = true;
		// For the `derive` that is the next entry, which takes it at once.
		if (handed !== undefined) handed.value = value;
		const r = goForward(i + 1);
		if (typeof (r as Thenable)?.then === "function") {
			inner = r as PromiseLike<Serialized>;
			inner.then(
				(v) => {
					settled = true;
					gave = v;
				},
				() => {
					settled = true;
				},
			);
		} else {
			settled = true;
			gave = r as Serialized;
		}
		return r;
	};

	// The decline that waited: on, to the function further out, or to
	// the next route when this was the outermost.
	const reroute = (): Awaitable<Serialized> => {
		if (mw.pending !== 0) return Promise.reject(DECLINED) as any;
		// `stop` has what a decline needs, and nothing holds it back now.
		const value = mw.rerouted!;
		mw.rerouted = undefined;
		return stop(value, mw.at);
	};

	const returned = (
		v: Typed | Serialized | undefined,
	): Awaitable<Serialized> => {
		ended = true;
		mw.pending--;
		if (mw.rerouted !== undefined) return reroute();
		if (!called) {
			return v === undefined
				? fail(
						new TypeError("A middleware must call next() or return a response"),
						i,
					)
				: stop(v, i);
		}
		if (!settled) mw.late = inner;
		if (v === undefined) {
			return threwLate(new TypeError("A middleware must return a response"));
		}
		if (v !== gave && protocol.isTyped(v)) {
			let s: Awaitable<Serialized>;
			try {
				s = protocol.serialize(v, ctx);
			} catch (e) {
				return threwLate(e);
			}
			if (typeof (s as Thenable)?.then === "function") {
				return Promise.resolve(s).then(
					(w) => runSerialized(i - 1, w),
					(e) => threwLate(e),
				);
			}
			return runSerialized(i - 1, s as Serialized);
		}
		return runSerialized(i - 1, v as Serialized);
	};

	// As an `afterSerialization` hook that throws.
	const threwLate = (e: unknown): Awaitable<Serialized> => {
		report(e);
		return runSerialized(i - 1, protocol.createErrorResponse(e, ctx));
	};

	const threw = (e: unknown): Awaitable<Serialized> => {
		ended = true;
		mw.pending--;
		if (mw.rerouted !== undefined) return reroute();
		if (!called) return fail(e, i);
		if (!settled) mw.late = inner;
		return threwLate(e);
	};

	mw.pending++;
	let r: Awaitable<Typed | Serialized>;
	try {
		r = fn(ctxNow, next, current);
	} catch (e) {
		return threw(e);
	}
	if (typeof (r as Thenable)?.then === "function") {
		return Promise.resolve(r as any).then(returned, threw);
	}
	return returned(r as Typed | Serialized);
}

// The end of a run: the cleanups of the entries up to `i`, and then what
// `done` gives, or `serialized` when there is no `done`. An error from a
// cleanup is reported and changes nothing else.
//
// Not a closure of `run`, which would be made for every request, also for
// the ones without a cleanup. And the response is an argument, not something
// a `done` of the caller holds: a function that a closure takes a parameter
// of pays for that on every call.
function cleanUp<Serialized>(
	entries: Entry[],
	ctxs: any[],
	wraps: ({ onCleanup?: () => unknown } | undefined)[],
	report: (e: unknown) => void,
	i: number,
	serialized: Serialized | undefined,
	done: (() => Awaitable<Serialized>) | undefined,
): Awaitable<Serialized> {
	while (i >= 0) {
		const entry = entries[i]!;
		let r: unknown;
		try {
			if (entry.type === ON_CLEANUP) {
				r = entry.fn!(ctxs[entry.index]);
			} else if (entry.type >= WRAP) {
				r = wraps[entry.index]?.onCleanup?.();
			}
		} catch (e) {
			report(e);
		}
		if (typeof (r as Thenable)?.then === "function") {
			const ci = i;
			return Promise.resolve(r as any).then(
				() => cleanUp(entries, ctxs, wraps, report, ci - 1, serialized, done),
				(e) => {
					report(e);
					return cleanUp(
						entries,
						ctxs,
						wraps,
						report,
						ci - 1,
						serialized,
						done,
					);
				},
			);
		}
		i--;
	}

	return done === undefined ? (serialized as Serialized) : done();
}
