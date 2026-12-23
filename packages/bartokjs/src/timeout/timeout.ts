import { defineMeta } from "../composer.ts";
import { fail, type ErrorResponse } from "../errors.ts";
import { failingWith, routeErrors } from "../declared.ts";
import { chain, type Next } from "../http.ts";
import type { ResponseBody, SerializedResponse } from "../response.ts";

/** The request's time limit, as `ctx.timeout`. */
export interface RequestTimeout {
	/**
	 * The request's time limit, in milliseconds: the value given to
	 * `timeout()`, or the route's own (`timeLimit`). `Infinity` for no limit.
	 */
	readonly ms: number;
	/** Whether the time is up and the client received the response. */
	readonly expired: boolean;
	/**
	 * An `AbortSignal` that aborts when the time is up, for anything that can
	 * be cancelled, such as a `fetch()` or a database query. Its reason is a
	 * `DOMException` named `TimeoutError`, like the one of
	 * `AbortSignal.timeout()`.
	 *
	 * The signal is created when it is first read, so a request that does
	 * not read it pays nothing for it. Read after the time is up, it is
	 * already aborted.
	 */
	readonly signal: AbortSignal;
}

/**
 * A route's own time limit in milliseconds, in place of the one given to
 * `timeout()`: a longer one for an upload, or `Infinity` for no limit.
 *
 * ```ts
 * app.post("/files", meta(timeLimit, 60_000), upload);
 * ```
 *
 * Only takes effect with a `timeout()` before the route, which reads it.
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
 * Answers a request that takes too long. When the time is up, the client
 * gets the failure `timeout`, a 503 unless the error map defines another
 * response (its entry is given `{ ms }`).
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
 * `timeout()` is a middleware, and the time limit covers everything after
 * it: the hooks before the handler, the handler, and the hooks after it,
 * until there is a response. A streamed body is not timed, so a stream,
 * server-sent events, and a WebSocket are not cut off.
 *
 * Nothing stops a handler that is running. When the time is up:
 *
 * - The hooks before the timeout get the 503 and finish. Put the hooks
 *   that every response needs (CORS headers, the log) before `timeout()`.
 * - The handler and the hooks after the timeout keep running. Their
 *   response is not sent to anybody, and its body is closed.
 *   `ctx.timeout.signal` and `ctx.timeout.expired` notify them. Anything
 *   that is given the signal stops by itself and throws, so a transaction
 *   that was added after the timeout rolls back instead of committing late.
 * - The request's cleanups wait until the handler has ended.
 *
 * The timer starts when the code after `timeout()` first awaits something.
 * The code that runs before that point could not be interrupted anyway,
 * and a request that never awaits gets no timer. A request that continues
 * to another route (`NO_MATCH`, a rewrite) gets the full time again for
 * that route.
 *
 * @param ms The time limit in milliseconds. `Infinity` for no limit, where
 * only the routes with a time limit of their own (`timeLimit`) have one.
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
