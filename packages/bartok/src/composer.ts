import type { ResolvedRoutes } from "./app.ts";

/**
 * What a hook or a handler may return: a value, or a promise of one.
 *
 * The run waits for anything that has a `then`, as `await` does: a
 * `Promise`, a promise of another realm (such as one that the platform made
 * and that is returned as it is inside the sandbox of a test runner), and
 * an object that is none and can be waited for, such as the builder of a
 * query. So an object with a `then` cannot be a value of the context as it
 * is: a `derive` that is to give the builder itself gives it inside another
 * object.
 *
 * The types ask for a `Promise` where a hook answers, and take the value
 * of a `derive` through `Awaited`, which looks into whatever has a
 * `then`, as the run does.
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
 * What a hook or a handler returns to say that its route is not the one for
 * this request, where it could have returned a response. The request then
 * goes to the next route that matches it, as if this one were not there, and
 * to what answers when no route does if there is none.
 *
 * Nothing of the route that declined runs after that: no `afterHandler`,
 * `onError` or `afterSerialization` hook, also not of the hooks that had
 * already run. What they did stays done (a body that was read is read), so a
 * route should decline as early as it can.
 *
 * Only a hook on the way to the handler can decline, and the handler itself.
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
 * What a hook or a handler returns to send the request to the route of
 * another path, where it could have returned a response:
 *
 * ```ts
 * app.get("/", () => rewrite("/index.html"));
 * ```
 *
 * The request is routed again from the start as a request for that path:
 * `request.path` is the new one, and `request.originalPath` is the one that
 * came. The client is not told (that would be a redirect). The method, the
 * query string, the headers and the body stay as they are.
 *
 * As with `NO_MATCH`, nothing of the route that returned it runs after
 * that, and the route of the new path starts with a context of its own. A
 * hook that runs for both sees the request twice, so one that rewrites every
 * request must tell apart the ones it has rewritten: a request that is
 * rewritten too many times is answered as an unhandled error.
 *
 * @param path The new path, without a query string. It is brought to
 * canonical form like the path of a request.
 */
export function rewrite(path: string): Rewrite {
	return new Rerouted(path) as unknown as Rewrite;
}

declare const REWRITE_BRAND: unique symbol;
export interface Rewrite {
	readonly [REWRITE_BRAND]: true;
}

/** What sends a request on to other routes. */
export type Reroute = NoMatch | Rewrite;

/**
 * How a composer tells responses apart and turns a typed response into a
 * serialized one. The composer itself knows nothing about HTTP.
 *
 * A typed response may also be a serialized one: `serialize` may fill in the
 * response it was given and return the same object. So a value that passes
 * `isTyped` is treated as typed, whatever `isSerialized` says about it.
 *
 * The other direction must not hold for the types: a response that is only
 * serialized must not be assignable to `Typed`. The composer collects the
 * typed responses a chain can return by keeping what is assignable to
 * `Typed`.
 */
export interface ResponseProtocol<Typed, Serialized> {
	isTyped(value: unknown): value is Typed;
	isSerialized(value: unknown): value is Serialized;
	serialize(response: Typed, ctx: any): Awaitable<Serialized>;
	/**
	 * The response sent when an error reaches the end of the chain with
	 * nothing having turned it into a response. It is given the error, which
	 * was reported already.
	 */
	createErrorResponse(error: unknown): Serialized;
	/**
	 * The response in a form that a hook may change, which is the response
	 * itself where it is one already. It is asked before a hook is given a
	 * serialized response that no hook was given before, and not where no
	 * hook is. Left out, a response is given as it is. It must not throw.
	 */
	changeable?(response: Serialized): Serialized;
}

// Flattens an intersection into a single object type. Applied only where a
// type is read (a hook's `ctx`), never in the `Provides` accumulator.
type Prettify<T> = { [K in keyof T]: T[K] } & {};

/**
 * A route as the handler has it: what `ctx.route` is for a request, and
 * what `onRoutesResolved` shows.
 */
export interface ResolvedRoute {
	/** Empty for a route that is for every method. */
	readonly method: string;
	/** As the handler will match it: with every prefix it was put under. */
	readonly pattern: string;
	/**
	 * What the route was put under: the part of the pattern that was not
	 * written where the route was, from the prefixes of the groups and the
	 * apps that it is in. `/` for a route that is under none, and for one
	 * that a hook added.
	 */
	readonly prefix: string;
	/** Whether an `onRoutesResolved` hook added it. */
	readonly generated: boolean;
}

/**
 * What a chain provides after another one was used in it: a key of the
 * other replaces the one that was there.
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
 * The property under which a hook's function brings entries of the meta:
 * a list of pairs, each an entry and what sets it. A chain that is given
 * such a function sets the entries where it puts the function. It is how a
 * function says something about the routes that it runs for
 * (`responses(map, fn)`, `failsWith(map, fn)`).
 */
export const BRINGS_META: unique symbol = Symbol.for("bartok.brings-meta");

// Where a context has the meta of its route: a map from entry to value.
// Only the contexts of routes for which an entry was set have it. A symbol,
// so that it is no key of the context for anyone else.
const META_OF = Symbol("meta");

/**
 * An entry of the meta of routes: the type of its value, and the value
 * where nothing has set one. Made with `defineMeta`.
 */
export class MetaKey<T, D extends T | undefined = undefined> {
	/** The value of the entry for a route where nothing has set it. */
	readonly default: D;
	/**
	 * What the entry is for, in a few words, if it was given any: for tools
	 * that list meta, as the description of a `Symbol` is. It need not be
	 * unique.
	 */
	readonly description: string | undefined;
	// Only so that `T` is part of the type.
	declare readonly $type?: T;

	constructor(defaultValue: D, description?: string) {
		this.default = defaultValue;
		this.description = description;
	}

	/**
	 * The value of this entry for the route that a context is for, or the
	 * default where nothing has set it. A route as `onRoutesResolved` shows
	 * it can be given in place of a context.
	 */
	get(ctx: object): T | D {
		const values = (ctx as { [META_OF]?: Map<unknown, unknown> })[META_OF];
		return (
			values !== undefined && values.has(this) ? values.get(this) : this.default
		) as T | D;
	}
}

/**
 * Defines an entry of the meta of routes. Meta is what is known about a
 * route when the app is put together, not when a request comes: a hook can
 * read what a route that is added after it says about itself.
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
 * The entry is the object that this returns: whoever defines one decides,
 * by exporting it or not, who can read and set it.
 *
 * @param defaultValue The value for a route where nothing has set the
 * entry. Without it, reading gives `undefined` there, and the type says so.
 * An object is frozen, since every such route gets the same one.
 * @param description What the entry is for, for tools that list meta, as
 * the description of a `Symbol` is. Nothing finds an entry by it: two with
 * the same description are two entries.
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

/** The context a hook sees: what the host gives plus what the chain added. */
export type Context<Requires, Provides> = Prettify<
	Omit<Requires, keyof Provides> & Provides
>;

/** Return-path hooks returned from a `wrap*` hook. They take no `ctx`. */
export interface WrapHooks<Typed, Serialized> {
	afterHandler?: (response: Typed) => Awaitable<Typed | Serialized | void>;
	onError?: (error: unknown) => Awaitable<Typed | Serialized | void>;
	afterSerialization?: (response: Serialized) => Awaitable<Serialized | void>;
	/**
	 * Runs last, and always: also when the other three do not, because a
	 * later hook or the handler returned `NO_MATCH` or a rewrite. See
	 * `onCleanup`.
	 */
	onCleanup?: () => Awaitable<void>;
}

/**
 * What a `wrapDerive` or `wrapRefine` hook returns: the value for its key,
 * and return-path hooks that share state with it through the closure.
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
 * What the methods of a builder return, as a function of the builder's new
 * type arguments. The composer's own kind gives a composer back; a class
 * built on the composer has a kind that gives that class back, and so gets
 * every hook method with the right return type.
 *
 * The fields are `unknown` so that intersecting them with the real types
 * gives the real types back. For the same reason the classes put no
 * constraints on these type parameters: a constraint would have to be
 * restated here with a conditional type, and the result would no longer be
 * the same type as the one a subclass writes down.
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
 * The `next` of a middleware: it runs what follows and gives the response
 * as it will be sent. With a type argument it is the `next` of a middleware
 * that defines a key (`useDerive`), and takes the value.
 */
export type MiddlewareNext<Serialized, Value = never> = [Value] extends [never]
	? () => Awaitable<Given<Serialized>>
	: (value: Value) => Awaitable<Given<Serialized>>;

declare const GIVEN: unique symbol;

/**
 * What the `next` of a middleware gives: the response as it will be sent.
 * The mark is in the type alone. It keeps a response of the middleware's
 * own apart: a typed response is a serialized one by its shape, so one that
 * is returned beside what `next` gave (`fail(…)` in one place, the
 * response in another) would be taken for the same by TypeScript, and
 * would be lost from the responses of the routes.
 */
export type Given<Serialized> = Serialized & { readonly [GIVEN]?: true };

/**
 * What becomes of the typed responses that one step adds to a chain, given
 * the context at that step. The composer's own kind leaves them as they are.
 * A kind can replace them: Bartok's HTTP layer turns the built-in errors
 * into what the error map in the context makes of them.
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
	 * The keys of the context the host passes in. When given, the handler is
	 * prepared at creation; otherwise on the first request, from the keys of
	 * the context it receives. A host that calls `prepare()` says them
	 * itself, so an app seldom has to.
	 */
	baseKeys?: readonly (keyof Requires & string)[];
	/**
	 * Receives every error that nothing turned into a response. Without it
	 * they go to the `onUnhandledError` of the adapter or of `serve()`, and
	 * are printed with `console.error` where there is none either.
	 */
	onUnhandledError?: (error: unknown, ctx: Requires) => void;
}

export interface Handler<Requires, Serialized, Produced = never> {
	/** Runs the chain on a copy of `ctx`. The object passed in is not changed. */
	(ctx: Requires): Awaitable<Serialized>;
	/**
	 * Creates a context with every key already in place, each holding
	 * `undefined`. The host sets its own keys by name and passes the object to
	 * `run()`. This is the fastest way in. The handler has to know the
	 * host's keys for it: from `prepare()`, or from the `baseKeys` option.
	 */
	createContext(): Requires;
	/**
	 * Tells the handler which keys the host passes in, so that
	 * `createContext()` can be used. An adapter calls this once, before the
	 * first request. It does nothing when the handler knows its keys already.
	 */
	prepare(baseKeys: readonly (keyof Requires & string)[]): void;
	/**
	 * Runs the chain on a context made by `createContext()`. An adapter
	 * gives its own `onUnhandledError` as well, if it has one: the errors
	 * of the run go there when the handler was made without one.
	 */
	run(
		ctx: Requires,
		onUnhandledError?: (error: unknown, ctx: Requires) => void,
	): Awaitable<Serialized>;
	/**
	 * The `onUnhandledError` that the handler was made with, if any. An
	 * adapter that has none of its own reports to it.
	 */
	readonly onUnhandledError:
		((error: unknown, ctx: Requires) => void) | undefined;
	/**
	 * Type only, never set: every typed response the handler can return.
	 * Read it with `ProducedBy`.
	 */
	readonly $produced?: [Produced];
}

/** Every typed response a handler can return. */
export type ProducedBy<H> =
	H extends Handler<any, any, infer Produced> ? Produced : never;

// Set from inside the class, which alone can reach its private fields. For
// classes that are built on the composer; not part of the package's
// interface.

/** The hooks of a chain. The array is the chain's own. */
export let hooksOf: (
	composer: Composer<any, any, any, any, any, any>,
) => Hook[];

/** The response protocol that a chain was made with. */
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

	/** Runs before the handler. Returning a response skips the rest. */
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

	/** Adds a key whose value is known when the chain is built. */
	decorate<K extends string, V>(
		key: K,
		value: V,
	): Builder<Self, Requires, Define<Provides, K, V>, Produced> {
		this.#hooks.push({ type: DECORATE, fn: undefined, key, value });
		return this as any;
	}

	/**
	 * Sets an entry of the meta of the routes that come after it. See
	 * `defineMeta`.
	 *
	 * Where the entry is set more than once for a route, the last one counts.
	 * A function in place of a value is given what the entry is at that
	 * point (its default when nothing has set it) and returns what it is to
	 * be. So an entry whose value is itself a function is set with a function
	 * that returns it.
	 *
	 * What a route's meta is, is fixed when the handler is made. A request
	 * for a route without meta pays nothing for it.
	 */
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
	 * Runs once when the handler of an app is made, with the routes that
	 * come after it: the routes that a `beforeHandler` in the same place
	 * would run for. So in an app it is given the routes added after it, in
	 * a group or an app that is used in another only routes of that group or
	 * app, from a plugin the routes after the place where the plugin is
	 * used, and in a chain that is given to one route that route.
	 *
	 * The hook is given one object, `ResolvedRoutes`: the `routes`, each with
	 * its method and its pattern; `add`, which adds routes; and the `prefix`
	 * that the place is under. An entry of the meta reads its value for a
	 * route: `entry.get(route)`. The hook is not shown the routes that it
	 * adds. The hooks that were added before it are, since they run later:
	 * the last one added runs first.
	 *
	 * It cannot wait for anything: the handler is made at once. An error
	 * from it is thrown by `createHandler`. A hook that has no routes after
	 * it runs as well, and is given none. One in a chain that is made a
	 * handler by itself, without an app, does not run.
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
	 * Adds a key whose value is resolved for each request. Returning a
	 * response skips the rest.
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
	 * Narrows the type of an existing key. Unlike `derive`, it can never give
	 * the key an unrelated type, so it never needs a new context.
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
	 * Runs after the handler, innermost first. May replace the response.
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
	 * Catches an error thrown by anything registered after it, up to and
	 * including `afterHandler` hooks. Returning a response recovers; returning
	 * nothing leaves the error for the next `onError`.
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

	/** Runs on the serialized response, innermost first. May replace it. */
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
	 * Runs when this run of the chain is over, whatever way it ended: with a
	 * response, with an error, or with `NO_MATCH` or a rewrite from a later
	 * hook or the handler, after which no other hook of the return path
	 * runs. It is where to give back what a hook took, and it is not told how
	 * the run ended.
	 *
	 * It runs once for each run that got as far as the place where it was
	 * added, after every `afterSerialization` hook, the last one added
	 * first. A request that goes on to another route runs the chain again,
	 * and that route starts when the cleanup is done. So the hook is about a
	 * run of the chain, not about the request: what is kept for the whole
	 * request must not be given back here.
	 *
	 * An error from it is reported as unhandled and changes nothing else.
	 */
	onCleanup(fn: (ctx: Context<Requires, Provides>) => Awaitable<void>): this {
		this.#hooks.push({ type: ON_CLEANUP, fn, key: "", value: undefined });
		return this;
	}

	/**
	 * Wraps the rest of the chain. May return a response to skip the rest, or
	 * return-path hooks that share state with it through the closure.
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
	 * A `derive` that also returns return-path hooks: the resolver returns
	 * `{ value, ...hooks }`, or a response to skip the rest. The hooks reach
	 * the context through the closure, which is the context as it was before
	 * the key was defined.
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
	 * A `refine` that also returns return-path hooks: the refiner returns
	 * `{ value, ...hooks }`, or a response to skip the rest.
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
	 * A middleware: a function around what follows, for what has to be done
	 * inside a function of somebody else (a transaction, a span, a store of
	 * `AsyncLocalStorage`). Where a hook will do, a hook costs less.
	 *
	 * `next()` runs what follows: the later hooks on the way in, the
	 * handler, every `afterHandler` and `onError` of the chain,
	 * serialization, and the `afterSerialization` hooks after this place.
	 * It gives the response as it will be sent, and a promise only where
	 * something in there gave one. What the function returns goes on to the
	 * `afterSerialization` hooks before this place: what `next()` gave, or
	 * a response of its own. Without a call to `next()`, what it returns is
	 * the answer, as it is for `beforeHandler`.
	 *
	 * A middleware that has a value for the context is given to
	 * `useDerive`.
	 *
	 * Where the route declines (`NO_MATCH`, `rewrite()`), `next()` rejects
	 * with `DECLINED`, and the request goes on to another route when the
	 * function has ended, whatever it returns or throws. `current()` gives
	 * the context as it is where the run has got to, with what later hooks
	 * added.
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
	 * The other chain is one without routes too. An app or a plugin is a
	 * type error and throws: its routes would be lost here, and so would
	 * what tells its hooks apart from the hooks of the chain that uses it.
	 * Use it in an app or in a plugin.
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
	 * A `derive` by a middleware (see `use`), for a value that there is
	 * only inside a function of somebody else: the middleware gives it to
	 * `next`, and what follows has it under the key.
	 *
	 * ```ts
	 * app.useDerive("tx", (ctx, next: Next<Tx>) =>
	 * 	db.transaction((tx) => next(tx)),
	 * );
	 * ```
	 *
	 * The type of the value is said on `next`, or as type arguments
	 * (`useDerive<"tx", Tx>(…)`): it is not found from the call. Everything
	 * else is as for a middleware of `use`.
	 *
	 * It is a middleware and a `derive` after it, which is given what `next`
	 * was. So the value is taken as what a `derive` returns: a key that is
	 * there is defined again, a promise is waited for, and a response is the
	 * answer.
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

/** A handler as the last hook of a chain. */
export function handlerHook(handler: (ctx: any) => unknown): Hook {
	return { type: BEFORE_HANDLER, fn: handler, key: "", value: undefined };
}

/**
 * Binds a response protocol, returning the function that starts a chain:
 *
 * ```ts
 * const chain = defineComposer(protocol);
 * const withUser = chain<{ request: Request }>().derive(...);
 * ```
 *
 * `Base` is what a chain needs when it is started without saying so.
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
const META = 8;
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
 * What `next()` of a middleware rejects with when the route declined. The
 * request goes on to another route once the middleware has ended, whatever
 * it does with this.
 */
export const DECLINED: Error = new Error(
	"The route declined: the request goes on to another route",
);

const NO_VALUE = "wrapDerive and wrapRefine must return a value or a response";
const NOWHERE = " was returned where there are no routes to go on to";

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
	return `A handler returned ${what}, which is not a response. Return one: json(value) makes a response of a value.`;
}

/** A hook as registered. Every hook has the same shape, whatever its type. */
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

/** A route as a route hook is shown it: an entry of the meta can read it. */
export function resolvedRoute(
	method: string,
	pattern: string,
	prefix: string,
	generated: boolean,
	hooks: Hook[],
): ResolvedRoute {
	const route: ResolvedRoute & { [META_OF]?: unknown } = {
		method,
		pattern,
		prefix,
		generated,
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

/** What an error goes to that nobody asked for. */
export const printError = (error: unknown): void => {
	console.error(error);
};

/**
 * Runs a plan on a context that was made from its template. Stays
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
			return runSerialized(reached - 1, protocol.createErrorResponse(error));
		}

		let r: Serialized;
		try {
			r = protocol.serialize(response as Typed, ctx) as typeof r;
		} catch (e) {
			report(e);
			return runSerialized(reached - 1, protocol.createErrorResponse(e));
		}
		if (typeof (r as Thenable)?.then === "function") {
			return Promise.resolve(r as any).then(
				(v) => runSerialized(reached - 1, v),
				(e) => {
					report(e);
					return runSerialized(reached - 1, protocol.createErrorResponse(e));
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
					serialized = protocol.createErrorResponse(e);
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
							return runSerialized(ci - 1, protocol.createErrorResponse(e));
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
						serialized = protocol.createErrorResponse(e);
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
								return runSerialized(ci - 1, protocol.createErrorResponse(e));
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
		return runSerialized(i - 1, protocol.createErrorResponse(e));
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
