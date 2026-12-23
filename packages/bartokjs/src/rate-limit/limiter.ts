import type { Awaitable } from "../composer.ts";
import type { RateLimitAnswer, RateLimitStore } from "./store.ts";

/** What a limiter says of a key: the store's answer, and whose it is. */
export interface RateLimitState extends RateLimitAnswer {
	/** How much may be counted in a window. */
	limit: number;
	/** The name of the limit, or `""` for one without. */
	name: string;
}

export interface RateLimiterOptions {
	/** Where it counts. */
	storage: RateLimitStore;
	/** How much may be counted in a window. */
	limit: number;
	/** How long a window is, in seconds. */
	window: number;
	/**
	 * What every key has before it in the store, so that two limiters on
	 * one store count apart.
	 */
	name?: string;
}

/** A limit, to count against by hand. */
export interface RateLimiter {
	/**
	 * Counts against the limit of `key`, 1 unless said, and says whether
	 * there was room. What is refused is not counted.
	 */
	hit(key: string, cost?: number): Awaitable<RateLimitState>;
	/** Counts nothing, and says whether one more would pass. */
	check(key: string): Awaitable<RateLimitState>;
	/** Forgets what was counted for `key`, where the store can. */
	reset(key: string): Awaitable<unknown>;
}

/**
 * A limit for what is not one count for one request, to ask in a handler:
 * the logins that failed for an account, the mails that were sent to an
 * address, what a request cost once that is known.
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
 * Unlike `rateLimit()`, it does not look away when the store fails: what
 * the store throws is thrown here, for the handler to decide.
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
