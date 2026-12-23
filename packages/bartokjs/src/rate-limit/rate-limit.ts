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
	 * Where it counts, or a function that says it for a request, for a
	 * store that comes with the request, as a binding of a worker does.
	 */
	storage: RateLimitStore | ((ctx: Ctx) => Awaitable<RateLimitStore>);
	/**
	 * How many requests of one client pass in a window, or a function that
	 * says it for a request: more for who pays more.
	 */
	limit: number | ((ctx: Ctx) => number);
	/** How long a window is, in seconds. */
	window: number;
	/**
	 * Who is asking, as what the requests are counted under. One that gets
	 * `null` or `undefined` is not counted and passes.
	 * @default `byAddress`: the address of the client, of which an IPv6
	 * address counts with its network.
	 */
	key?: (ctx: Ctx) => string | null | undefined;
	/**
	 * A name for the limit, which every key has before it in the store. Two
	 * limiters on one store need it to count apart.
	 */
	name?: string;
	/**
	 * Sees every response of a request that was counted or refused, with
	 * what the limiter knows: for headers that tell the client. What it does
	 * to the response is sent.
	 */
	onResponse?: (
		response: SerializedResponse,
		state: RateLimitState,
		ctx: Ctx,
	) => void;
}

/**
 * What a route says about its limit: how much a request of it costs, or a
 * limit of its own, which has a name and is counted apart.
 */
export type RouteRateLimit =
	| {
			/** How much a request counts, in place of 1. */
			cost: number;
			name?: undefined;
			limit?: undefined;
			window?: undefined;
	  }
	| {
			/** The name of the limit: it is counted apart, under this. */
			name: string;
			/** Its limit, where that is not the limiter's. */
			limit?: number;
			/** Its window in seconds, where that is not the limiter's. */
			window?: number;
			cost?: number;
	  };

const options = defineMeta<false | RouteRateLimit>(undefined, "rateLimit");

/**
 * What a route says about its limit, for a route to be given (or the routes
 * after it, with `use`): `false` for none, what a request of it costs, or a
 * limit of its own.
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
 * A limit of its own has a name, under which it is counted: apart from the
 * limiter's own, and together with the other routes that say the same name.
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
 * The address of the client, as what its requests are counted under: the
 * `key` of `rateLimit()` unless another is given, and for a key that falls
 * back on it (`(ctx) => ctx.user?.id ?? byAddress(ctx)`).
 *
 * An IPv4 address is counted by itself. An IPv6 address is counted with
 * its network, the first 64 bits: a subscriber is given at least that many
 * addresses, and could come from another one with every request. `null`
 * where the platform says no address.
 *
 * It is `request.remoteAddress`: behind a proxy it is the proxy's, and
 * everybody is one client, unless the server was told of its proxies.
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
 * Lets a client ask the routes after it only so often: `limit` requests in
 * `window` seconds, and a 429 for what is over.
 *
 * ```ts
 * const app = bartok()
 * 	.use(rateLimit({ storage: memoryRateLimitStore(), limit: 100, window: 60 }))
 * 	.get("/articles", listArticles);
 * ```
 *
 * - A client is its address (`byAddress`), or what `key` says.
 * - The answer to what is over is the failure `tooManyRequests`, a 429
 *   with `Retry-After`, which an entry of the error map can give a body.
 * - The handlers have `ctx.rateLimit`: what is left, and when it is whole
 *   again. It is `undefined` for a request that was not counted.
 * - A route says otherwise with `rateLimitOptions()`.
 * - A store that fails lets the request pass, and is reported as an
 *   unhandled error.
 *
 * A request that no route takes runs no hooks, and so is not counted: see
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
