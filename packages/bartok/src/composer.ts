export type Awaitable<T> = T | Promise<T>;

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
	 * nothing having turned it into a response.
	 */
	createErrorResponse(): Serialized;
}

// Flattens an intersection into a single object type. Applied only where a
// type is read (a hook's `ctx`), never in the `Provides` accumulator.
type Prettify<T> = { [K in keyof T]: T[K] } & {};

// A key that already exists is replaced, whatever its old type was.
type Define<Provides, K extends string, V> = K extends keyof Provides
	? Omit<Provides, K> & { [key in K]: V }
	: Provides & { [key in K]: V };

/** The context a hook sees: what the host gives plus what the chain added. */
export type Context<Requires, Provides> = Prettify<
	Omit<Requires, keyof Provides> & Provides
>;

/** Return-path hooks returned from a `wrap*` hook. They take no `ctx`. */
export interface WrapHooks<Typed, Serialized> {
	afterHandler?: (response: Typed) => Awaitable<Typed | Serialized | void>;
	onError?: (error: unknown) => Awaitable<Typed | Serialized | void>;
	afterSerialization?: (response: Serialized) => Awaitable<Serialized | void>;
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
type RequirementsMet<Ctx, R> = Ctx extends R
	? unknown
	: { "This chain's context is missing what the other chain requires": R };

export interface CreateHandlerOptions<Requires> {
	/**
	 * The keys of the context the host passes in. When given, the handler is
	 * prepared at creation; otherwise on the first request, from the keys of
	 * the context it receives. Required for `createContext()`.
	 */
	baseKeys?: readonly (keyof Requires & string)[];
	/**
	 * Receives every error that nothing turned into a response. Defaults to
	 * `console.error`.
	 */
	onUnhandledError?: (error: unknown, ctx: Requires) => void;
}

export interface Handler<Requires, Serialized, Produced = never> {
	/** Runs the chain on a copy of `ctx`. The object passed in is not changed. */
	(ctx: Requires): Awaitable<Serialized>;
	/**
	 * Creates a context with every key already in place, each holding
	 * `undefined`. The host sets its own keys by name and passes the object to
	 * `run()`. This is the fastest way in. Needs the `baseKeys` option.
	 */
	createContext(): Requires;
	/** Runs the chain on a context made by `createContext()`. */
	run(ctx: Requires): Awaitable<Serialized>;
	/**
	 * Type only, never set: every typed response the handler can return.
	 * Read it with `ProducedBy`.
	 */
	readonly $produced?: [Produced];
}

/** Every typed response a handler can return. */
export type ProducedBy<H> =
	H extends Handler<any, any, infer Produced> ? Produced : never;

export class Composer<
	// The context this chain is run with
	Requires extends object,
	// What this chain adds to the context
	Provides extends object,
	Typed,
	Serialized,
	// Every typed response the chain can return so far
	Produced extends Typed = never,
> {
	constructor(protocol: ResponseProtocol<Typed, Serialized>) {
		this.#protocol = protocol;
	}

	/** Runs before the handler. Returning a response skips the rest. */
	beforeHandler<R extends Awaitable<Typed | Serialized | void>>(
		fn: (ctx: Context<Requires, Provides>) => R,
	): Composer<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced | Extract<Awaited<R>, Typed>
	> {
		this.#hooks.push({ type: BEFORE_HANDLER, fn, key: "", value: undefined });
		return this as any;
	}

	/** Adds a key whose value is known when the chain is built. */
	decorate<K extends string, V>(
		key: K,
		value: V,
	): Composer<Requires, Define<Provides, K, V>, Typed, Serialized, Produced> {
		this.#hooks.push({ type: DECORATE, fn: undefined, key, value });
		return this as any;
	}

	/**
	 * Adds a key whose value is resolved for each request. Returning a
	 * response skips the rest.
	 */
	derive<K extends string, V>(
		key: K,
		resolver: (ctx: Context<Requires, Provides>) => V,
	): Composer<
		Requires,
		Define<Provides, K, Exclude<Awaited<V>, Typed | Serialized>>,
		Typed,
		Serialized,
		Produced | Extract<Awaited<V>, Typed>
	> {
		this.#hooks.push({ type: DERIVE, fn: resolver, key, value: undefined });
		return this as any;
	}

	/**
	 * Narrows the type of an existing key. Unlike `derive`, it can never give
	 * the key an unrelated type, so it never needs a new context.
	 */
	refine<
		K extends keyof Context<Requires, Provides> & string,
		V extends Awaitable<Context<Requires, Provides>[K] | Typed | Serialized>,
	>(
		key: K,
		refiner: (ctx: Context<Requires, Provides>) => V,
	): Composer<
		Requires,
		Define<Provides, K, Exclude<Awaited<V>, Typed | Serialized>>,
		Typed,
		Serialized,
		Produced | Extract<Awaited<V>, Typed>
	> {
		this.#hooks.push({ type: REFINE, fn: refiner, key, value: undefined });
		return this as any;
	}

	/**
	 * Runs after the handler, innermost first. May replace the response.
	 */
	afterHandler<R extends Awaitable<Typed | Serialized | void>>(
		fn: (response: Typed, ctx: Context<Requires, Provides>) => R,
	): Composer<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced | Extract<Awaited<R>, Typed>
	> {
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
	): Composer<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced | Extract<Awaited<R>, Typed>
	> {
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
	 * Wraps the rest of the chain. May return a response to skip the rest, or
	 * return-path hooks that share state with it through the closure.
	 */
	wrap<
		R extends Awaitable<
			WrapHooks<Typed, Serialized> | Typed | Serialized | void
		>,
	>(
		fn: (ctx: Context<Requires, Provides>) => R,
	): Composer<
		Requires,
		Provides,
		Typed,
		Serialized,
		Produced | WrapProduced<Awaited<R>, Typed>
	> {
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
			WrapValueHooks<unknown, Typed, Serialized> | Typed | Serialized
		>,
	>(
		key: K,
		resolver: (ctx: Context<Requires, Provides>) => R,
	): Composer<
		Requires,
		Define<Provides, K, WrapValue<Awaited<R>, Typed, Serialized>>,
		Typed,
		Serialized,
		Produced | WrapProduced<Awaited<R>, Typed>
	> {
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
		>,
	>(
		key: K,
		refiner: (ctx: Context<Requires, Provides>) => R,
	): Composer<
		Requires,
		Define<Provides, K, WrapValue<Awaited<R>, Typed, Serialized>>,
		Typed,
		Serialized,
		Produced | WrapProduced<Awaited<R>, Typed>
	> {
		this.#hooks.push({
			type: WRAP_REFINE,
			fn: refiner,
			key,
			value: undefined,
		});
		return this as any;
	}

	/**
	 * Appends another chain's hooks as they are now. Changing `other`
	 * afterwards does not affect this chain.
	 */
	use<R extends object, P extends object, OtherProduced extends Typed>(
		other: Composer<R, P, Typed, Serialized, OtherProduced> &
			RequirementsMet<Context<Requires, Provides>, R>,
	): Composer<
		Requires,
		Omit<Provides, keyof P> & P,
		Typed,
		Serialized,
		Produced | OtherProduced
	> {
		this.#hooks.push(...other.#hooks);
		return this as any;
	}

	/** Returns an independent copy of this chain. */
	fork(): Composer<Requires, Provides, Typed, Serialized, Produced> {
		const copy = new Composer<Requires, Provides, Typed, Serialized, Produced>(
			this.#protocol,
		);
		copy.#hooks = this.#hooks.slice();
		return copy;
	}

	createHandler<H extends Awaitable<Typed | Serialized>>(
		handler: (ctx: Context<Requires, Provides>) => H,
		options: CreateHandlerOptions<Requires> = {},
	): Handler<Requires, Serialized, Produced | Extract<Awaited<H>, Typed>> {
		const protocol = this.#protocol;
		const hooks: Hook[] = [
			...this.#hooks,
			{ type: BEFORE_HANDLER, fn: handler, key: "", value: undefined },
		];
		const onUnhandledError =
			options.onUnhandledError ?? ((error: unknown) => console.error(error));

		let plan = options.baseKeys && compile(hooks, options.baseKeys);

		const result = ((base: Requires) => {
			plan ??= compile(hooks, Object.keys(base));
			return run(
				plan,
				protocol,
				onUnhandledError,
				Object.assign({ ...plan.template }, base),
			);
		}) as Handler<Requires, Serialized, Produced | Extract<Awaited<H>, Typed>>;

		result.createContext = () => {
			if (!plan) {
				throw new Error("createContext() needs the baseKeys option");
			}

			return { ...plan.template } as Requires;
		};

		result.run = (ctx) => run(plan!, protocol, onUnhandledError, ctx);

		return result;
	}

	#protocol: ResponseProtocol<Typed, Serialized>;
	#hooks: Hook[] = [];
}

/**
 * Binds a response protocol, returning the function that starts a chain:
 *
 * ```ts
 * const compose = defineComposer(protocol);
 * const chain = compose<{ request: Request }>().derive(...);
 * ```
 */
export function defineComposer<Typed, Serialized>(
	protocol: ResponseProtocol<Typed, Serialized>,
): <Requires extends object = {}>() => Composer<
	Requires,
	{},
	Typed,
	Serialized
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
// The types that return per-request hooks come last, so that one comparison
// (`type >= WRAP`) finds them.
const WRAP = 7;
const WRAP_DERIVE = 8;
const WRAP_REFINE = 9;

const NO_VALUE = "wrapDerive and wrapRefine must return a value or a response";

// A hook as registered. Every hook has the same shape, whatever its type.
interface Hook {
	type: number;
	fn: ((...args: any[]) => any) | undefined;
	key: string;
	value: unknown;
}

// A hook prepared for one handler.
interface Entry extends Hook {
	// DECORATE, DERIVE and WRAP_DERIVE: whether this step starts a new context.
	copy: boolean;
	// AFTER_SERIALIZATION: index of the context the hook sees.
	// WRAP and its variants: index of the slot holding the hooks it returned.
	index: number;
}

interface Plan {
	entries: Entry[];
	// Has every key the chain can define, so that a context never changes
	// shape after it is created.
	template: Record<string, unknown>;
	wrapCount: number;
}

function compile(hooks: Hook[], baseKeys: readonly string[]): Plan {
	const base = new Set(baseKeys);
	const keys = new Set(baseKeys);
	const entries: Entry[] = [];
	let depth = 0;
	let wrapCount = 0;
	// Whether any hook was given the current context since it was created.
	// Such a hook may still hold it, in a closure or for its return path, so
	// a key it was typed with must not change under it. Only `decorate` takes
	// no context.
	let received = false;

	for (const hook of hooks) {
		let copy = false;
		let index = hook.type >= WRAP ? wrapCount++ : 0;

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

	return { entries, template, wrapCount };
}

const NO_WRAPS: undefined[] = [];

// Stays synchronous until a hook returns a promise.
function run<Typed, Serialized>(
	plan: Plan,
	protocol: ResponseProtocol<Typed, Serialized>,
	onUnhandledError: (error: unknown, ctx: any) => void,
	ctx: any,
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

	const report = (e: unknown): void => {
		try {
			onUnhandledError(e, ctx);
		} catch {
			// Nothing sensible is left to do with an error from the reporter.
		}
	};

	// A hook at index `i` returned a response.
	const stop = (
		value: Typed | Serialized,
		i: number,
	): Awaitable<Serialized> => {
		reached = i;
		if (!protocol.isTyped(value)) return runSerialized(i - 1, value);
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
					let r: Awaitable<Typed | Serialized | void>;
					try {
						r = entry.fn!(activeCtx);
					} catch (e) {
						return fail(e, i);
					}
					if (r instanceof Promise) {
						const ci = i;
						return r.then(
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
					if (r instanceof Promise) {
						const ci = i;
						return r.then(
							(v) => {
								if (protocol.isTyped(v) || protocol.isSerialized(v)) {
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
					if (protocol.isTyped(r) || protocol.isSerialized(r)) {
						return stop(r, i);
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
					let r: Awaitable<
						WrapHooks<Typed, Serialized> | Typed | Serialized | void
					>;
					try {
						r = entry.fn!(activeCtx);
					} catch (e) {
						return fail(e, i);
					}
					if (r instanceof Promise) {
						const ci = i;
						return r.then(
							(v) => {
								if (v !== undefined && v !== null) {
									if (protocol.isTyped(v) || protocol.isSerialized(v)) {
										return stop(v, ci);
									}
									wraps[entry.index] = v;
								}
								return goForward(ci + 1);
							},
							(e) => fail(e, ci),
						);
					}
					if (r !== undefined && r !== null) {
						if (protocol.isTyped(r) || protocol.isSerialized(r)) {
							return stop(r, i);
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
					if (r instanceof Promise) {
						const ci = i;
						return r.then(
							(v) => {
								if (protocol.isTyped(v) || protocol.isSerialized(v)) {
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
					if (protocol.isTyped(r) || protocol.isSerialized(r)) {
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
					let r: Awaitable<Typed | Serialized | void>;
					try {
						r = entry.fn!(response, activeCtx);
					} catch (e) {
						error = e;
						hasError = true;
						response = undefined;
						break;
					}
					if (r instanceof Promise) {
						const cj = j;
						return r.then(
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
					let r: Awaitable<Typed | Serialized | void>;
					try {
						r = entry.fn!(error, activeCtx);
					} catch (e) {
						error = e;
						break;
					}
					if (r instanceof Promise) {
						const cj = j;
						return r.then(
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
						let r: Awaitable<Typed | Serialized | void>;
						try {
							r = hooks.afterHandler(response as Typed);
						} catch (e) {
							error = e;
							hasError = true;
							response = undefined;
							break;
						}
						if (r instanceof Promise) {
							const cj = j;
							return r.then(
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
						let r: Awaitable<Typed | Serialized | void>;
						try {
							r = hooks.onError(error);
						} catch (e) {
							error = e;
							break;
						}
						if (r instanceof Promise) {
							const cj = j;
							return r.then(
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
			return runSerialized(reached - 1, protocol.createErrorResponse());
		}

		let r: Awaitable<Serialized>;
		try {
			r = protocol.serialize(response as Typed, ctx);
		} catch (e) {
			report(e);
			return runSerialized(reached - 1, protocol.createErrorResponse());
		}
		if (r instanceof Promise) {
			return r.then(
				(v) => runSerialized(reached - 1, v),
				(e) => {
					report(e);
					return runSerialized(reached - 1, protocol.createErrorResponse());
				},
			);
		}
		return runSerialized(reached - 1, r);
	};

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
				let r: Awaitable<Serialized | void>;
				try {
					r = entry.fn!(serialized, ctxs[entry.index]);
				} catch (e) {
					report(e);
					serialized = protocol.createErrorResponse();
					i--;
					continue;
				}
				if (r instanceof Promise) {
					const ci = i;
					const current = serialized;
					return r.then(
						(v) => runSerialized(ci - 1, v === undefined ? current : v),
						(e) => {
							report(e);
							return runSerialized(ci - 1, protocol.createErrorResponse());
						},
					);
				}
				if (r !== undefined) serialized = r;
			} else if (entry.type >= WRAP) {
				const hooks = wraps[entry.index];
				if (hooks?.afterSerialization) {
					let r: Awaitable<Serialized | void>;
					try {
						r = hooks.afterSerialization(serialized);
					} catch (e) {
						report(e);
						serialized = protocol.createErrorResponse();
						i--;
						continue;
					}
					if (r instanceof Promise) {
						const ci = i;
						const current = serialized;
						return r.then(
							(v) => runSerialized(ci - 1, v === undefined ? current : v),
							(e) => {
								report(e);
								return runSerialized(ci - 1, protocol.createErrorResponse());
							},
						);
					}
					if (r !== undefined) serialized = r;
				}
			}
			i--;
		}

		return serialized;
	};

	return goForward(0);
}
