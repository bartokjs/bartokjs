import type { Awaitable } from "../composer.ts";

/** What a store is asked: how much to count, against what. */
export interface RateLimitHit {
	/** How much may be counted in a window. */
	limit: number;
	/** How long a window is, in seconds. */
	window: number;
	/**
	 * How much to count. With `0` nothing is counted, and the answer says
	 * whether one more would pass.
	 */
	cost: number;
}

/** What a store answers. */
export interface RateLimitAnswer {
	/**
	 * Whether there was room for the cost, which was counted then. What is
	 * refused is not counted: a client that goes on asking is let in again
	 * when the others would be.
	 */
	allowed: boolean;
	/** How much is left now, as a whole number. */
	remaining: number;
	/**
	 * In how many seconds the same would pass, if nothing else is counted
	 * meanwhile: `0` for what passed. `Infinity` for a cost that is above the
	 * limit, which never passes.
	 */
	retryAfter: number;
	/** In how many seconds nothing will be counted any more. */
	reset: number;
}

/**
 * Where a limiter counts: one method, which counts and answers in one step.
 * How it counts is the store's own business, and so is what it has to be
 * for the limit to hold: a store counts once for everybody who shares it,
 * so one in the memory of a process is the limit of that process.
 *
 * A key is what is limited (a client) with the name of its limit before
 * it. A store is not asked with two windows for one key.
 */
export interface RateLimitStore {
	hit(key: string, hit: RateLimitHit): Awaitable<RateLimitAnswer>;
	/** Forgets what was counted under `key`. A store that cannot leaves it out. */
	reset?(key: string): Awaitable<unknown>;
}

/**
 * What is counted in two windows next to each other, at a time, and what
 * that means for a cost: the arithmetic of a sliding window that is counted
 * in two fixed ones, for a store that keeps those two numbers.
 *
 * What the window before counted is taken to have come evenly, so of it
 * the part counts that the window of the length that ends now still
 * covers. So no more than the limit passes at once, where a fixed window
 * lets twice the limit through, at its end and at the beginning of the
 * next. What passes in any stretch of the length of a window can still be
 * more than the limit, when the window before had it all at its end.
 *
 * @param previous What the window before this one counted.
 * @param current What this one has counted.
 * @param elapsed How much of this window is over, from 0 to 1.
 * @param decided Whether there was room, for a store that decided it
 * where it counts, by the same rule: the two must not differ by a hair.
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
