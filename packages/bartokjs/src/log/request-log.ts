import { DECLINED, defineMeta } from "../composer.ts";
import { chain, meta, type Next } from "../http.ts";
import type { BaseContext } from "../request.ts";
import {
	consoleLogger,
	type ConsoleLoggerOptions,
	type Logger,
	type LogLevel,
} from "./logger.ts";

/** What `requestLog()` writes, and through what. */
export interface RequestLogOptions extends ConsoleLoggerOptions {
	/**
	 * The logger to write through: one of pino, or anything of its shape
	 * (`Logger`). Without it, a simple one that writes to the console
	 * (`consoleLogger()`), which `level` and `format` are for. Another
	 * logger has its own.
	 */
	logger?: Logger;
	/**
	 * More fields for the line of a request: who asked, which tenant. It
	 * is called when the response is there, with the context as it is
	 * then, so with what the hooks after the log added; the type cannot
	 * know those keys.
	 *
	 * Nothing of a request is written unasked that could be private: no
	 * header and no query.
	 */
	fields?: (ctx: BaseContext & { [key: string]: unknown }) => object;
}

// What a route says about its line: `false` for none, or the level of the
// line of a request that went well.
const options = defineMeta<false | LogLevel>(undefined, "log");

/**
 * What a route says about its line in the log, for a route to be given
 * (or the routes after it, with `use`): `false` for no line, or the level
 * of the line where the request went well, in place of `"info"`.
 *
 * ```ts
 * app.get("/health", logOptions(false), () => text("ok"));
 * ```
 *
 * A request that failed is written at its level all the same, unless the
 * route has no line.
 */
export function logOptions(option: false | LogLevel) {
	return meta(options, option);
}

/**
 * Writes a line for every request, and gives the handlers a logger,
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
 * The line has the method, the path, the pattern of the route, the status
 * and the time in milliseconds. Its level is by the status: `error` from
 * 500, `warn` from 400, `info` below. With a `requestId()` before it, the
 * line and everything that is written through `ctx.log` has the ID.
 *
 * It is written when the response is there, not when it has been sent: for
 * a body that is streamed, the time is the time until its headers. Put it
 * before whatever may answer in the place of a handler (a timeout), so
 * that the line has the answer that the client gets.
 */
export function requestLog(given: RequestLogOptions = {}) {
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
				const level: LogLevel =
					status >= 500 ? "error" : status >= 400 ? "warn" : (option ?? "info");
				const request = ctx.request;
				const line: Record<string, unknown> = {
					method: request.method,
					path: request.path,
					route: (ctx as { route?: { pattern?: string } }).route?.pattern,
					status,
					ms: Math.round((performance.now() - started) * 10) / 10,
				};

				try {
					if (more) Object.assign(line, more(current()));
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
 * A function for `onUnhandledError`, of `serve()` or of
 * `app.createHandler()`: what was thrown and nobody answered is written as
 * an `error`, through the logger of its request where the request has one
 * (so with its ID), and through the one that is given here otherwise.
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
