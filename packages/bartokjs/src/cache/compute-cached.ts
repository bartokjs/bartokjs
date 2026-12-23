import { printError, type Awaitable } from "../composer.ts";
import type { BartokRequest } from "../request.ts";
import type { CacheEntry, CacheStore } from "./store.ts";

export interface ComputeCachedOptions<T> {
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
	storage: CacheStore<CacheEntry<T>>;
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
export async function computeCached<T>(
	options: ComputeCachedOptions<T>,
): Promise<T> {
	const { ctx, storage, key, compute, xfetchBeta, inflightMap } = options;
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
			await storage.setItem(
				key,
				{ value, expiry: Date.now() + ttl, delta },
				keep,
			);
		} catch (error) {
			report(error);
		}

		return value;
	}

	let entry: CacheEntry<T> | null | undefined;
	try {
		entry = await storage.getItem(key);
	} catch (error) {
		report(error);
	}

	if (entry === null || entry === undefined) return revalidate();

	const now = Date.now();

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

		return entry.value;
	}

	if (entry.expiry + swr > now) {
		behind(revalidate());
		return entry.value;
	}

	return revalidate();
}
