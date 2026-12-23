import type { Awaitable } from "../composer.ts";
import type { RateLimitAnswer, RateLimitStore } from "./store.ts";

/**
 * A limiter's state for a key: the store's answer, with the limit and its
 * name.
 */
export interface RateLimitState extends RateLimitAnswer {
	/** The maximum count in a window. */
	limit: number;
	/** The limit's name, or `""` for a limit without one. */
	name: string;
}

export interface RateLimiterOptions {
	/** The store that counts. */
	storage: RateLimitStore;
	/** The maximum count in a window. */
	limit: number;
	/** The window's length, in seconds. */
	window: number;
	/**
	 * The limit's name, which prefixes every key in the store, so that two
	 * limiters that share a store count separately.
	 */
	name?: string;
}

/** A rate limit that a handler counts against itself. */
export interface RateLimiter {
	/**
	 * Counts `cost` against the limit of `key`, 1 by default, and returns
	 * whether there was room. A refused hit is not counted.
	 */
	hit(key: string, cost?: number): Awaitable<RateLimitState>;
	/** Counts nothing, and returns whether one more hit would pass. */
	check(key: string): Awaitable<RateLimitState>;
	/** Clears the count of `key`, if the store supports it. */
	reset(key: string): Awaitable<unknown>;
}

/**
 * Creates a rate limiter for a handler to call, for counts that are not one
 * per request: the failed logins of an account, the emails sent to an
 * address, or the cost of a request once it is known.
 *
 * ```ts
 * const failedLogins = rateLimiter({ storage, limit: 5, window: 900 });
 *
 * app.post("/login", parseJson(Login), async (ctx) => {
 * 	const { email, password } = ctx.body;
 * 	const state = await failedLogins.check(email);
 * 	if (!state.allowed) return fail(ctx, "tooManyAttempts", 429);
 *
 * 	const user = await logIn(email, password);
 * 	if (!user) {
 * 		await failedLogins.hit(email);
 * 		return fail(ctx, "wrongPassword", 401);
 * 	}
 * 	// …
 * });
 * ```
 *
 * Unlike `rateLimit()`, `rateLimiter()` does not ignore a failing store. An
 * error that the store throws is thrown to the caller, and the handler
 * decides what it means.
 */
export function rateLimiter(options: RateLimiterOptions): RateLimiter {
	const { storage, limit, window, name = "" } = options;
	checkAboveZero("rateLimiter", "limit", limit);
	checkAboveZero("rateLimiter", "window", window);
	const prefix = name === "" ? "" : name + ":";

	function ask(key: string, cost: number): Awaitable<RateLimitState> {
		const answer = storage.hit(prefix + key, { limit, window, cost });
		return typeof (answer as PromiseLike<unknown>).then === "function"
			? (answer as Promise<RateLimitAnswer>).then((answer) =>
					stateOf(answer, limit, name),
				)
			: stateOf(answer as RateLimitAnswer, limit, name);
	}

	return {
		hit(key, cost = 1) {
			if (!(cost >= 0)) {
				throw new TypeError(
					`rateLimiter: a cost must be a number, 0 or more, not ${String(cost)}`,
				);
			}

			return ask(key, cost);
		},
		check: (key) => ask(key, 0),
		reset: (key) => storage.reset?.(prefix + key),
	};
}

export function stateOf(
	answer: RateLimitAnswer,
	limit: number,
	name: string,
): RateLimitState {
	return {
		allowed: answer.allowed,
		limit,
		remaining: answer.remaining,
		retryAfter: answer.retryAfter,
		reset: answer.reset,
		name,
	};
}

export function checkAboveZero(
	who: string,
	what: "limit" | "window",
	value: unknown,
): void {
	if (!(Number.isFinite(value) && (value as number) > 0)) {
		throw new TypeError(
			what === "limit"
				? `${who}: a limit must be a number above zero, not ${String(value)}`
				: `${who}: a window must be a number of seconds above zero, not ${String(value)}`,
		);
	}
}
