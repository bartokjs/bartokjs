import { defineMeta } from "../composer.ts";
import { fail, type ErrorResponse } from "../errors.ts";
import { failingWith, routeErrors } from "../declared.ts";
import { chain, type Next } from "../http.ts";
import type { ResponseBody, SerializedResponse } from "../response.ts";

/** What a request has of its timeout, as `ctx.timeout`. */
export interface RequestTimeout {
	/**
	 * The time that the request has, in milliseconds: what `timeout()` was
	 * given, or what the route says (`timeLimit`). `Infinity` for none.
	 */
	readonly ms: number;
	/** Whether the time is up, and the client was answered. */
	readonly expired: boolean;
	/**
	 * A signal that aborts when the time is up, for what can be stopped: a
	 * `fetch()`, a query. Its reason is a `DOMException` named
	 * `TimeoutError`, as that of `AbortSignal.timeout()` is.
	 *
	 * It is made when it is first read, so a request that does not read it
	 * pays nothing for it. One that reads it after the time is up gets a
	 * signal that has aborted.
	 */
	readonly signal: AbortSignal;
}

/**
 * The time that a route has, for a route to say another than `timeout()`
 * was given: a longer one for an upload, `Infinity` for none.
 *
 * ```ts
 * app.post("/files", meta(timeLimit, 60_000), upload);
 * ```
 *
 * It says nothing by itself: a `timeout()` before the route reads it.
 */
export const timeLimit = defineMeta<number>(undefined, "timeLimit");

// More than this and a timer of JavaScript fires at once. No timer then,
// as for `Infinity`: a request does not take 24 days.
const LONGEST = 2_147_483_647;

class Limit implements RequestTimeout {
	readonly ms: number;
	expired = false;
	#controller: AbortController | undefined;

	constructor(ms: number) {
		this.ms = ms;
	}

	get signal(): AbortSignal {
		let controller = this.#controller;
		if (controller === undefined) {
			controller = this.#controller = new AbortController();
			if (this.expired) controller.abort(reason(this.ms));
		}
		return controller.signal;
	}

	expire(): void {
		this.expired = true;
		this.#controller?.abort(reason(this.ms));
	}
}

type TimedOut = ErrorResponse<"timeout", 503, { ms: number }>;

const reason = (ms: number): DOMException =>
	new DOMException(`The request took longer than ${ms} ms`, "TimeoutError");

/**
 * Answers a request that takes too long: when the time is up, the client
 * gets the failure `timeout`, a 503 unless the error map says otherwise
 * (its entry is given `{ ms }`).
 *
 * ```ts
 * const app = bartok()
 * 	.use(cors())
 * 	.use(timeout(5_000))
 * 	.get("/report", async (ctx) =>
 * 		json(await db.report({ signal: ctx.timeout.signal })),
 * 	);
 * ```
 *
 * It is a middleware, and what it times is what comes after it: the hooks
 * on the way in, the handler, and the way back, until there is a response.
 * A body that is streamed is not timed, so a stream, server-sent events
 * and a WebSocket are not cut.
 *
 * Nothing stops a handler that is running. When the time is up:
 *
 * - The hooks before the timeout see the 503 and finish: put before it
 *   what every response needs (the headers of CORS, the log).
 * - The handler and the hooks after the timeout run on, for a response
 *   that nobody is sent; a body of it is closed. `ctx.timeout.signal`
 *   tells them, and `ctx.timeout.expired`: what is given the signal stops
 *   by itself and throws, and so a transaction that was added after the
 *   timeout rolls back instead of committing late.
 * - The cleanups of the request wait until the handler has ended.
 *
 * The time counts from where what follows first waits for something: what
 * runs before that could not be interrupted anyway, and a request that
 * never waits gets no timer. A request that goes on to another route
 * (`NO_MATCH`, a rewrite) has the time again for that route.
 *
 * @param ms The time in milliseconds. `Infinity` for none, where only the
 * routes that say a time of their own (`timeLimit`) are to have one.
 */
export function timeout(ms: number) {
	if (typeof ms !== "number" || !(ms > 0)) {
		throw new TypeError(
			`timeout: the time must be a number of milliseconds above 0, or Infinity for no timeout, not ${String(ms)}`,
		);
	}

	return chain()
		.meta(routeErrors, failingWith({ timeout: 503 }))
		.useDerive("timeout", (ctx, next: Next<RequestTimeout>) => {
			const set = timeLimit.get(ctx);
			const limit = new Limit(set === undefined ? ms : set);
			const rest = next(limit);

			if (
				!(limit.ms <= LONGEST) ||
				typeof (rest as PromiseLike<unknown>).then !== "function"
			) {
				return rest;
			}

			return new Promise<SerializedResponse | TimedOut>((resolve, reject) => {
				const timer = setTimeout(() => {
					limit.expire();
					try {
						resolve(fail(ctx, "timeout", 503, { ms: limit.ms }));
					} catch (error) {
						// An entry of the error map that throws.
						reject(error as Error);
					}
				}, limit.ms);

				(rest as Promise<SerializedResponse>).then(
					(response) => {
						if (limit.expired) {
							discard(response.body);
							return;
						}

						clearTimeout(timer);
						resolve(response);
					},
					(error: unknown) => {
						// Also a route that declines. After the time is up this
						// does nothing: the client was answered.
						clearTimeout(timer);
						reject(error as Error);
					},
				);
			});
		});
}

// Lets a body know that it will not be read.
function discard(body: ResponseBody): void {
	if (body === null || typeof body === "string" || body instanceof Uint8Array) {
		return;
	}

	if (typeof ReadableStream === "function" && body instanceof ReadableStream) {
		body.cancel().catch(() => {});
		return;
	}

	const iterator = body as Partial<AsyncIterator<Uint8Array>>;
	if (typeof iterator.return === "function") {
		void Promise.resolve(iterator.return()).catch(() => {});
	}
}
