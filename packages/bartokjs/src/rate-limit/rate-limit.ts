import {
	defineMeta,
	type Awaitable,
	type WrapValueHooks,
} from "../composer.ts";
import { fail, type BuiltinErrors } from "../errors.ts";
import { failingWith, routeErrors } from "../declared.ts";
import { chain, meta, type Chain } from "../http.ts";
import type { BaseContext } from "../request.ts";
import type { SerializedResponse, TypedResponse } from "../response.ts";
import { checkAboveZero, stateOf, type RateLimitState } from "./limiter.ts";
import type { RateLimitAnswer, RateLimitStore } from "./store.ts";

export interface RateLimitOptions<Ctx extends BaseContext = BaseContext> {
	/**
	 * The store that counts the requests, or a function that returns the
	 * store for a request, for a store that comes with the request, such as
	 * a worker's binding.
	 */
	storage: RateLimitStore | ((ctx: Ctx) => Awaitable<RateLimitStore>);
	/**
	 * Number of requests that one client can send in a window, or a
	 * function that returns the number for a request, such as a higher
	 * limit for a paid plan.
	 */
	limit: number | ((ctx: Ctx) => number);
	/** The window's length, in seconds. */
	window: number;
	/**
	 * Returns the client's identity, the key that its requests are counted
	 * under. A request whose key is `null` or `undefined` is not counted,
	 * and passes.
	 * @default `byAddress`: the client's address, where an IPv6 address is
	 * counted by its network.
	 */
	key?: (ctx: Ctx) => string | null | undefined;
	/**
	 * The limit's name, which prefixes every key in the store. Two limiters
	 * that share a store require a name each to count separately.
	 */
	name?: string;
	/**
	 * Called with every response to a request that was counted or refused,
	 * and the limiter's state, to add the headers that the clients read.
	 * Changes to the response are sent.
	 */
	onResponse?: (
		response: SerializedResponse,
		state: RateLimitState,
		ctx: Ctx,
	) => void;
}

/**
 * A route's rate limit options: the cost of a request, or a limit of the
 * route's own, which has a name and is counted separately.
 */
export type RouteRateLimit =
	| {
			/** The amount that a request counts, in place of 1. */
			cost: number;
			name?: undefined;
			limit?: undefined;
			window?: undefined;
	  }
	| {
			/** The limit's name, under which it is counted separately. */
			name: string;
			/** The limit, if it differs from the limiter's. */
			limit?: number;
			/** The window in seconds, if it differs from the limiter's. */
			window?: number;
			cost?: number;
	  };

const options = defineMeta<false | RouteRateLimit>(undefined, "rateLimit");

/**
 * Overrides the rate limit options for a route (or for the routes after
 * it, with `use`): `false` for no limit, the cost of a request, or a limit
 * of the route's own.
 *
 * ```ts
 * app
 * 	.get("/health", rateLimitOptions(false), health)
 * 	.post("/export", rateLimitOptions({ cost: 10 }), exportAll)
 * 	.post(
 * 		"/login",
 * 		rateLimitOptions({ name: "login", limit: 5, window: 900 }),
 * 		login,
 * 	);
 * ```
 *
 * A route's own limit has a name, under which it is counted separately
 * from the limiter's limit, and together with the other routes that use the
 * same name.
 */
export function rateLimitOptions(option: false | RouteRateLimit) {
	if (option !== false) {
		const { name, limit, window, cost } = option;
		if (limit !== undefined) checkAboveZero("rateLimitOptions", "limit", limit);
		if (window !== undefined) {
			checkAboveZero("rateLimitOptions", "window", window);
		}

		if ((limit !== undefined || window !== undefined) && !name) {
			throw new TypeError(
				"rateLimitOptions: `name` is required with `limit` or `window`: a route with a limit of its own is counted separately, under that name",
			);
		}

		if (cost !== undefined && !(Number.isFinite(cost) && cost > 0)) {
			throw new TypeError(
				`rateLimitOptions: a cost must be a number above zero, not ${String(cost)}`,
			);
		}
	}

	return meta(options, option);
}

/**
 * Returns the client's address as the key that its requests are counted
 * under. It is the default `key` of `rateLimit()`, and a key function can
 * fall back on it (`(ctx) => ctx.user?.id ?? byAddress(ctx)`).
 *
 * An IPv4 address is counted by itself. An IPv6 address is counted by its
 * network, the first 64 bits, because a subscriber has at least that many
 * addresses, and could send every request from another one. Returns `null`
 * when the platform reports no address.
 *
 * The address is `request.remoteAddress`. Behind a proxy, it is the
 * proxy's, and all clients count as one, until the server is configured
 * with its trusted proxies.
 */
export function byAddress(ctx: BaseContext): string | null {
	const address = ctx.request.remoteAddress;
	if (address === null || !address.includes(":")) return address;
	// An IPv4 address that is written as one of IPv6.
	if (address.includes(".")) return address;

	// As a platform writes it, the first four groups are the network as it
	// is: nothing left out among them, no zeros before a group, no capitals.
	let colons = 0;
	let start = 0;
	for (let i = 0; i < address.length; i++) {
		const code = address.charCodeAt(i);
		if (code === 58) {
			if (i === start) break;
			if (++colons === 4) return address.slice(0, i) + "::/64";
			start = i + 1;
		} else if (
			(code === 48 && i === start && address.charCodeAt(i + 1) !== 58) ||
			(code >= 65 && code <= 70) ||
			code === 37
		) {
			break;
		}
	}

	const zone = address.indexOf("%");
	const plain = zone === -1 ? address : address.slice(0, zone);
	const gap = plain.indexOf("::");

	let groups: string[];
	if (gap === -1) {
		groups = plain.split(":");
	} else {
		const before = gap === 0 ? [] : plain.slice(0, gap).split(":");
		const after =
			gap === plain.length - 2 ? [] : plain.slice(gap + 2).split(":");
		groups = before;
		for (let i = 8 - before.length - after.length; i > 0; i--) groups.push("0");
		for (const group of after) groups.push(group);
	}

	let network = "";
	for (let i = 0; i < 4; i++) {
		// As it is written shortest, so that one network is one key.
		const group = (groups[i] ?? "0").replace(/^0+(?=.)/, "").toLowerCase();
		network += group + ":";
	}

	return network + ":/64";
}

type Hooks = WrapValueHooks<
	RateLimitState | undefined,
	TypedResponse,
	SerializedResponse
>;

const isThenable = <T>(value: Awaitable<T>): value is Promise<T> =>
	typeof (value as { then?: unknown } | null | undefined)?.then === "function";

// Not counted: the request passes, and has no state.
const PASSED: Hooks = { value: undefined };

/**
 * Limits how often a client can send requests to the routes after it:
 * `limit` requests in `window` seconds, and a 429 for a request over the
 * limit.
 *
 * ```ts
 * const app = bartok()
 * 	.use(rateLimit({ storage: memoryRateLimitStore(), limit: 100, window: 60 }))
 * 	.get("/articles", listArticles);
 * ```
 *
 * - A client is identified by its address (`byAddress`), or by `key`.
 * - A request over the limit gets the failure `tooManyRequests`, a 429
 *   with `Retry-After`. An entry in the error map can give it a body.
 * - The handlers have `ctx.rateLimit`, with the remaining count and the
 *   time until the count is back at zero. It is `undefined` for a request
 *   that was not counted.
 * - `rateLimitOptions()` overrides the options for a route.
 * - When the store fails, the request passes, and the error is reported as
 *   an unhandled error.
 *
 * A request that no route matches runs no hooks, so it is not counted. See
 * `onNoRoute`.
 */
export function rateLimit<Ctx extends BaseContext = BaseContext>(
	given: RateLimitOptions<Ctx>,
	// Written, and not left to be inferred: what is inferred has every
	// response among those of a route behind the limiter, since a hook of
	// `wrapDerive` may answer with any, and names the error by an error map
	// of a context that is not known here, which a declaration file cannot
	// say.
): Chain<
	{ rateLimit: RateLimitState | undefined },
	Ctx,
	BuiltinErrors["tooManyRequests"]
> {
	const { storage, limit, window, name = "", onResponse } = given;
	const keyOf = given.key ?? byAddress;
	if (typeof limit !== "function") checkAboveZero("rateLimit", "limit", limit);
	checkAboveZero("rateLimit", "window", window);

	function settle(
		ctx: Ctx,
		answer: RateLimitAnswer,
		limit: number,
		name: string,
	): Hooks {
		const state = stateOf(answer, limit, name);
		if (state.allowed && !onResponse) return { value: state };

		return {
			value: state,
			afterSerialization(response) {
				// For an answer of the error map too, which has no headers of
				// the limiter's.
				if (
					!state.allowed &&
					state.retryAfter !== Infinity &&
					!response.headers.has("retry-after")
				) {
					response.headers.set(
						"retry-after",
						String(Math.ceil(state.retryAfter)),
					);
				}

				onResponse?.(response, state, ctx);
			},
		};
	}

	// A store that fails is no reason to refuse everybody.
	function failed(ctx: Ctx, error: unknown): Hooks {
		ctx.request.reportError(error);
		return PASSED;
	}

	function count(
		ctx: Ctx,
		store: RateLimitStore,
		key: string,
		cost: number,
		limit: number,
		window: number,
		name: string,
	): Awaitable<Hooks> {
		let answer: Awaitable<RateLimitAnswer>;
		try {
			answer = store.hit(key, { limit, window, cost });
		} catch (error) {
			return failed(ctx, error);
		}

		return isThenable(answer)
			? answer.then(
					(answer) => settle(ctx, answer, limit, name),
					(error: unknown) => failed(ctx, error),
				)
			: settle(ctx, answer, limit, name);
	}

	return chain<Ctx>()
		.meta(routeErrors, failingWith({ tooManyRequests: 429 }))
		.wrapDerive("rateLimit", (ctx): Awaitable<Hooks> => {
			const own = ctx as unknown as Ctx;
			const option = options.get(own);
			if (option === false) return PASSED;

			const client = keyOf(own);
			if (client === null || client === undefined) return PASSED;

			const tier = option?.name ?? name;
			const most =
				option?.limit ?? (typeof limit === "function" ? limit(own) : limit);
			const length = option?.window ?? window;
			const cost = option?.cost ?? 1;
			const key = tier === "" ? client : tier + ":" + client;

			if (typeof storage !== "function") {
				return count(own, storage, key, cost, most, length, tier);
			}

			let store: Awaitable<RateLimitStore>;
			try {
				store = storage(own);
			} catch (error) {
				return failed(own, error);
			}

			return isThenable(store)
				? store.then(
						(store) => count(own, store, key, cost, most, length, tier),
						(error: unknown) => failed(own, error),
					)
				: count(own, store, key, cost, most, length, tier);
		})
		.beforeHandler((ctx) => {
			const state = (ctx as { rateLimit?: RateLimitState }).rateLimit;
			if (state === undefined || state.allowed) return;

			const seconds = Math.ceil(state.retryAfter);
			return fail(
				ctx as BaseContext,
				"tooManyRequests",
				429,
				{ name: state.name, limit: state.limit, retryAfter: seconds },
				seconds === Infinity ? undefined : { "retry-after": String(seconds) },
			);
		});
}
