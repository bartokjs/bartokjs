import { DECLINED, defineMeta } from "../composer.ts";
import { chain, meta, type Next } from "../http.ts";
import type { BaseContext } from "../request.ts";
import {
	consoleLogger,
	type ConsoleLoggerOptions,
	type Logger,
	type LogLevel,
} from "./logger.ts";

/**
 * Options of `requestLog()`. `Later` is the type of the context values that
 * the hooks after the log add, for `fields`.
 */
export interface RequestLogOptions<
	Later extends object = { [key: string]: unknown },
> extends ConsoleLoggerOptions {
	/**
	 * Logger to write through: a pino logger, or any object of its shape
	 * (`Logger`). By default, a simple logger that writes to the console
	 * (`consoleLogger()`), which `level` and `format` configure. Another
	 * logger has its own configuration.
	 */
	logger?: Logger;
	/**
	 * Returns more fields for a request's line, such as the user or the
	 * tenant. Called when the response exists, with the context at that
	 * point, so the context has the values that the hooks after the log
	 * added. The type cannot know their keys: name them in the type argument
	 * of `requestLog()`. Each is optional in the function, because a hook
	 * that responds early leaves the later values out. Without a type
	 * argument, every key is `unknown`.
	 *
	 * ```ts
	 * requestLog<{ user: User }>({
	 * 	fields: (ctx) => ({ user: ctx.user?.id }),
	 * });
	 * ```
	 *
	 * By default, nothing that could be private is logged: no headers and no
	 * query string.
	 */
	fields?: (ctx: BaseContext & Partial<Later>) => object;
}

// What a route says about its line: `false` for none, or the level of the
// line of a request that went well.
const options = defineMeta<false | LogLevel>(undefined, "log");

/**
 * Configures a route's log line, for the route that it is given to (or
 * the routes after it, with `use`): `false` for no line, or the level of
 * the line for a request that succeeded, instead of `"info"`.
 *
 * ```ts
 * app.get("/health", logOptions(false), () => text("ok"));
 * ```
 *
 * A request that failed is still logged at the level of its status, unless
 * the route has no line. A request whose client disconnected (a 499) is
 * logged at the route's level.
 */
export function logOptions(option: false | LogLevel) {
	return meta(options, option);
}

/**
 * Writes a log line for every request, and gives the handlers a logger,
 * `ctx.log`.
 *
 * ```ts
 * const app = bartok()
 * 	.use(requestId())
 * 	.use(requestLog())
 * 	.get("/notes/{id}", (ctx) => {
 * 		ctx.log.info({ note: ctx.params.id }, "read");
 * 		return json(note);
 * 	});
 * ```
 *
 * The line has the method, the path, the route's pattern, the status, and
 * the duration in milliseconds. Its level depends on the status: `error`
 * from 500, `warn` from 400, and `info` below that. A request whose client
 * disconnected has the status 499, and its line is an `info` line too.
 * With a `requestId()` before it, the line and every line that is written
 * through `ctx.log` have the ID.
 *
 * The line is written when the response exists, not when it has been
 * sent. For a streamed body, the duration is the time until the headers.
 * Put `requestLog()` before any hook that can respond instead of a handler
 * (such as a timeout), so that the line has the response that the client
 * gets.
 */
export function requestLog<Later extends object = { [key: string]: unknown }>(
	given: RequestLogOptions<Later> = {},
) {
	const base = given.logger ?? consoleLogger(given);
	const more = given.fields;

	return chain<BaseContext>().useDerive(
		"log",
		(ctx, next: Next<Logger>, current) => {
			const id = (ctx as { requestId?: unknown }).requestId;
			const log = typeof id === "string" ? base.child({ requestId: id }) : base;

			const option = options.get(ctx);
			if (option === false) return next(log);

			const started = performance.now();
			const rest = next(log);

			const write = (status: number): void => {
				// A 499 is a client that disconnected, which is no failure.
				const level: LogLevel =
					status >= 500
						? "error"
						: status >= 400 && status !== 499
							? "warn"
							: (option ?? "info");
				const request = ctx.request;
				const line: Record<string, unknown> = {
					method: request.method,
					path: request.path,
					route: (ctx as { route?: { pattern?: string } }).route?.pattern,
					status,
					ms: Math.round((performance.now() - started) * 10) / 10,
				};

				try {
					if (more) {
						Object.assign(
							line,
							more(current() as BaseContext & Partial<Later>),
						);
					}
				} catch (error) {
					// The line is written without them, and says why.
					line.fieldsError = String(error);
				}

				log[level](line, "request");
			};

			if (typeof (rest as PromiseLike<unknown>).then !== "function") {
				write((rest as { status: number }).status);
				return rest;
			}

			return (rest as Promise<Awaited<typeof rest>>).then(
				(response) => {
					write(response.status);
					return response;
				},
				(error: unknown) => {
					// A route that declined is no request that was answered: the
					// route that it goes on to has the line.
					if (error !== DECLINED) write(500);
					throw error;
				},
			);
		},
	);
}

/**
 * Returns a function for the `onUnhandledError` of `serve()` or of
 * `app.createHandler()`. The function writes an unhandled error as an
 * `error` line, through the logger of the error's request when the request
 * has one (so the line has its ID), and through the given logger
 * otherwise.
 *
 * ```ts
 * const logger = consoleLogger();
 * const app = bartok().use(requestId()).use(requestLog({ logger }));
 * serve(app, { onUnhandledError: logUnhandledError(logger) });
 * ```
 */
export function logUnhandledError(
	logger: Logger = consoleLogger(),
): (error: unknown, ctx: object | undefined) => void {
	return (error, ctx) => {
		const own = (ctx as { log?: Partial<Logger> } | undefined)?.log;
		(typeof own?.error === "function" ? (own as Logger) : logger).error(
			{ err: error },
			"unhandled error",
		);
	};
}
