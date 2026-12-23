import type { Awaitable } from "../composer.ts";

/** A request to a rate limit store: the amount to count, and the limit. */
export interface RateLimitHit {
	/** The maximum count in a window. */
	limit: number;
	/** The window's length, in seconds. */
	window: number;
	/**
	 * The amount to count. With `0`, nothing is counted, and the answer
	 * reports whether one more would pass.
	 */
	cost: number;
}

/** A rate limit store's answer. */
export interface RateLimitAnswer {
	/**
	 * Whether there was room for the cost, which was then counted. A refused
	 * hit is not counted, so a client that keeps sending requests is let in
	 * again at the same time as a client that waited.
	 */
	allowed: boolean;
	/** The remaining count, as an integer. */
	remaining: number;
	/**
	 * Seconds until the same hit would pass, if nothing else is counted in
	 * the meantime. `0` for a hit that passed. `Infinity` for a cost above
	 * the limit, which never passes.
	 */
	retryAfter: number;
	/** Seconds until the count is back at zero. */
	reset: number;
}

/**
 * A store that a rate limiter counts in. Its one method counts and answers
 * in one step. The store decides how it counts, and how the limit holds. A
 * store counts once for all of its users, so a store in a process's memory
 * limits that process.
 *
 * A key is the limited client, prefixed with the limit's name. A store is
 * never called with two windows for one key.
 */
export interface RateLimitStore {
	hit(key: string, hit: RateLimitHit): Awaitable<RateLimitAnswer>;
	/**
	 * Clears the count under `key`. A store that cannot clear a count leaves
	 * this method out.
	 */
	reset?(key: string): Awaitable<unknown>;
}

/**
 * Returns a store's answer for a hit, from the counts of two adjacent fixed
 * windows and the time: the arithmetic of a sliding window that is counted
 * in two fixed windows, for a store that keeps those two counts.
 *
 * The previous window's count is treated as spread evenly over that
 * window, and only the part that a window ending now still covers counts.
 * So no more than the limit passes at once, where a fixed window lets
 * twice the limit through, at its end and at the beginning of the next.
 * The requests that pass in any span of one window's length can still
 * exceed the limit, when the previous window had all of its count at its
 * end.
 *
 * @param previous The previous window's count.
 * @param current The current window's count.
 * @param elapsed The elapsed part of the current window, from 0 to 1.
 * @param decided Whether there was room, for a store that decided it where
 * it counts, by the same rule. The store's decision must match this
 * function's rule exactly.
 */
export function slidingWindow(
	previous: number,
	current: number,
	elapsed: number,
	{ limit, window, cost }: RateLimitHit,
	decided?: boolean,
): RateLimitAnswer {
	const used = previous * (1 - elapsed) + current;
	const needed = cost === 0 ? 1 : cost;
	// What is a hair over by the arithmetic of fractions is not over.
	const allowed = decided ?? used + needed <= limit + 1e-9;
	const left = window * (1 - elapsed);

	let retryAfter = 0;
	if (!allowed) {
		const room = limit - needed;
		if (room < 0) {
			retryAfter = Infinity;
		} else if (current <= room) {
			// Enough of the window before will be forgotten in this one.
			retryAfter = Math.max(
				0,
				window * (1 - elapsed - (room - current) / previous),
			);
		} else {
			// Not before this window is the one before, and enough of it
			// forgotten in turn.
			retryAfter = left + window * (1 - room / current);
		}
	}

	const counted = allowed ? current + cost : current;

	return {
		allowed,
		remaining: Math.max(
			0,
			Math.floor(limit - used - (allowed ? cost : 0) + 1e-9),
		),
		retryAfter,
		reset: counted > 0 ? left + window : previous > 0 ? left : 0,
	};
}
