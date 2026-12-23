import { printError, type Awaitable } from "../composer.ts";
import type { BartokRequest } from "../request.ts";
import type { CacheEntry, CacheStore } from "./store.ts";

export interface ComputeCachedOptions<T> {
	/**
	 * The context of the request that this is for, or `null` outside one. It
	 * has to be said, so that it is not left out by mistake: with it, work
	 * that goes on after the value was given is the request's
	 * (`request.waitUntil()`), and what goes wrong with the store is
	 * reported as the request's. Without it, the work is nobody's to wait
	 * for, and what goes wrong is printed.
	 */
	ctx: { request: Pick<BartokRequest, "waitUntil" | "reportError"> } | null;
	/** Where the value is kept. */
	storage: CacheStore<CacheEntry<T>>;
	/** What the value is kept under. */
	key: string;
	/** Makes the value, when the store has none that is good. */
	compute: () => Awaitable<T>;
	/** For how many seconds a value is fresh. */
	ttl: number;
	/**
	 * For how many more seconds a value that is no longer fresh is still
	 * given, while a new one is made behind it ("stale while revalidate").
	 * So nobody waits for a value that is asked for often enough.
	 * @default 0
	 */
	swr?: number;
	/**
	 * Has a value made again a little before it stops being fresh, by a
	 * draw at each read whose odds rise as the end comes near and with the
	 * time that the value took to make ("X-Fetch"). So a value that many
	 * ask for does not run out for all of them at once. `1` is the usual
	 * setting; more starts earlier. The one who draws it is given the value
	 * that is there, and the new one is made behind them.
	 */
	xfetchBeta?: number;
	/**
	 * A map that is kept between the calls (at the top of a module), by
	 * which calls for the same key at the same time share one `compute`. It
	 * empties itself.
	 */
	inflightMap?: Map<string, Promise<unknown>>;
}

// By how much longer a value is kept when it may be made again early, in
// times of what it took to make and of `xfetchBeta`: the draw asks for more
// than five times that about once in 150 reads.
const XFETCH_PADDING_FACTOR = 5;

/**
 * Gives the value that a store has under a key, and makes it first when
 * the store has none that is good:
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
 * A store that fails does not fail the call: one that cannot be read is
 * taken to have nothing, one that cannot be written is left without the
 * value, and both are reported. What `compute` throws is thrown.
 *
 * The type of the value is that of `compute`. It is a claim about what
 * the store gives back, which is not checked.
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
