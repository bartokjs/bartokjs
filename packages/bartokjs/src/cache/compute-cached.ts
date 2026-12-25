import { printError, type Awaitable } from "../composer.ts";
import type { BartokRequest } from "../request.ts";
import type { CacheEntry, CacheStore } from "./store.ts";

/**
 * A pair of functions that `computeCached()` calls: `serialize()` on a
 * value before the store is given it, and `deserialize()` on what the store
 * returned. Either can return a promise.
 *
 * `deserialize()` takes what `serialize()` returns. The return type of
 * `deserialize()` is not checked: the value's type is the return type of
 * `compute`.
 */
export interface CacheSerialization<T = any, Stored = any> {
	serialize(value: T): Awaitable<Stored>;
	deserialize(stored: Stored): unknown;
}

export interface ComputeCachedOptions<T, Stored = T> {
	/**
	 * The request's context, or `null` outside of a request. Required, so
	 * that it is not left out by mistake. With a context, the work that
	 * continues after the value was returned is passed to
	 * `request.waitUntil()`, and the store's errors are reported through
	 * the request. With `null`, nothing waits for that work, and errors are
	 * printed.
	 */
	ctx: { request: Pick<BartokRequest, "waitUntil" | "reportError"> } | null;
	/** The store that keeps the value. */
	storage: CacheStore<CacheEntry<NoInfer<Stored>>>;
	/** The key that the value is stored under. */
	key: string;
	/** Computes the value, when the store has no valid value. */
	compute: () => Awaitable<T>;
	/** Seconds that a value is fresh. */
	ttl: number;
	/**
	 * Seconds after `ttl` during which a stale value is still returned,
	 * while a new value is computed in the background ("stale while
	 * revalidate"). So nobody waits for a value that is requested often
	 * enough.
	 * @default 0
	 */
	swr?: number;
	/**
	 * Computes a value again shortly before it becomes stale ("X-Fetch").
	 * Each read draws at random, and the probability rises as the expiry
	 * comes near, and with the time that the value took to compute. So a
	 * value that many callers request does not expire for all of them at
	 * once. `1` is the usual setting, and a higher value starts earlier.
	 * The caller whose draw triggers it gets the current value, and the new
	 * value is computed in the background.
	 */
	xfetchBeta?: number;
	/**
	 * A `Map` that is kept between the calls (at the top level of a module),
	 * with which concurrent calls for the same key share one `compute`. An
	 * entry is removed when its `compute` settles.
	 */
	inflightMap?: Map<string, Promise<unknown>>;
	/**
	 * Serializes the value before the store is given it, and deserializes
	 * what the store returned. By default, the store is given the value
	 * itself: the memory store keeps the object, and the Redis and KV stores
	 * write it as JSON, so a `Date` comes back as a string, and a `Map` or
	 * a `Uint8Array` inside the value as a plain object. A value that is
	 * itself a string or a `Uint8Array` is stored unchanged.
	 *
	 * - `{ serialize: structuredClone, deserialize: structuredClone }`
	 *   copies the value on its way into the memory store and out of it, so
	 *   a caller that changes its value does not change another caller's.
	 * - The `node:v8` module (`serialization: v8`, after
	 *   `import * as v8 from "node:v8"`) preserves what `structuredClone()`
	 *   preserves, in a database too. Bun writes a different format than
	 *   Node and Deno, so they cannot read each other's values.
	 * - Any other pair of functions, such as those of devalue. The Redis and
	 *   KV stores store the string or the bytes that `serialize()` returns
	 *   unchanged, and return bytes as a `Uint8Array`.
	 *
	 * If `deserialize()` throws, the value is treated as missing, and the
	 * error is reported. If `serialize()` throws, the store is left without
	 * the value, and the error is reported. The call that computed a value
	 * returns that value, not a copy.
	 */
	// The value's type is that of `compute` alone: a function that takes
	// anything, as `structuredClone()`, would make it `unknown`.
	serialization?: CacheSerialization<NoInfer<T>, Stored>;
}

// By how much longer a value is kept when it may be made again early, in
// times of what it took to make and of `xfetchBeta`: the draw asks for more
// than five times that about once in 150 reads.
const XFETCH_PADDING_FACTOR = 5;

/**
 * Returns the value that a store has under a key, and computes it first
 * when the store has no valid value:
 *
 * ```ts
 * const stats = await computeCached({
 * 	ctx,
 * 	storage,
 * 	key: "stats",
 * 	compute: () => db.computeStats(),
 * 	ttl: 60,
 * 	swr: 300,
 * });
 * ```
 *
 * A store that fails does not fail the call. If a read fails, the value is
 * treated as missing. If a write fails, the store is left without the
 * value. Both errors are reported. An error that `compute` throws is
 * thrown to the caller.
 *
 * The value's type is the return type of `compute`. The type is a claim
 * about what the store returns, and it is not checked.
 */
export async function computeCached<T, Stored = T>(
	options: ComputeCachedOptions<T, Stored>,
): Promise<T> {
	const { ctx, key, compute, xfetchBeta, inflightMap, serialization } = options;
	// What the store keeps is the value itself without `serialization`.
	const storage = options.storage as CacheStore<CacheEntry<unknown>>;
	const ttl = options.ttl * 1000;
	const swr = (options.swr ?? 0) * 1000;

	if (!(ttl > 0) || !(swr >= 0)) {
		throw new TypeError(
			`Invalid cache times: ttl must be a number of seconds above 0, and swr a number of seconds from 0. Got ttl ${options.ttl} and swr ${options.swr}`,
		);
	}

	function report(error: unknown): void {
		if (ctx) ctx.request.reportError(error);
		else printError(error);
	}

	function behind(promise: Promise<unknown>): void {
		if (ctx) ctx.request.waitUntil(promise);
		else promise.catch(report);
	}

	function revalidate(): Promise<T> {
		if (!inflightMap) return make();

		const pending = inflightMap.get(key);
		if (pending) return pending as Promise<T>;

		const promise = make();
		inflightMap.set(key, promise);
		const forget = (): void => {
			if (inflightMap.get(key) === promise) inflightMap.delete(key);
		};
		promise.then(forget, forget);

		return promise;
	}

	async function make(): Promise<T> {
		const start = Date.now();
		const value = await compute();
		const delta = Date.now() - start;

		let keep = ttl + swr;
		if (xfetchBeta) keep += delta * xfetchBeta * XFETCH_PADDING_FACTOR;

		try {
			const stored = serialization
				? await serialization.serialize(value)
				: value;

			await storage.setItem(
				key,
				{ value: stored, expiry: Date.now() + ttl, delta },
				keep,
			);
		} catch (error) {
			report(error);
		}

		return value;
	}

	let entry: CacheEntry<unknown> | null | undefined;
	try {
		entry = await storage.getItem(key);
	} catch (error) {
		report(error);
	}

	if (entry === null || entry === undefined) return revalidate();

	const now = Date.now();
	// What is too old to be given is not read.
	if (!(entry.expiry + swr > now)) return revalidate();

	let value: T;
	if (serialization) {
		try {
			value = (await serialization.deserialize(entry.value as Stored)) as T;
		} catch (error) {
			report(error);
			return revalidate();
		}
	} else {
		value = entry.value as T;
	}

	if (entry.expiry > now) {
		// The logarithm is below zero, so this is the time now and a stretch
		// that is drawn; `Math.random()` may give 0, which has none.
		if (
			xfetchBeta &&
			entry.delta &&
			now - entry.delta * xfetchBeta * Math.log(Math.random() || 1e-15) >=
				entry.expiry
		) {
			behind(revalidate());
		}

		return value;
	}

	behind(revalidate());
	return value;
}
