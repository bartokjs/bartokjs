import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Node middleware, as Connect and Express have it. A middleware responds
 * to the request, calls `next()` to pass the request on, or calls
 * `next(error)`.
 *
 * (Declared as a method, so that a middleware with Express's types is
 * accepted: Express's request and response extend Node's.)
 */
export type NodeMiddleware = {
	middleware(
		req: IncomingMessage,
		res: ServerResponse,
		next: (error?: unknown) => void,
	): unknown;
}["middleware"];

/**
 * Error middleware, which Connect and Express distinguish from other
 * middleware by its four parameters. It is called only for an error of a
 * middleware before it. In a list, add it through {@link errorMiddleware}.
 */
export type NodeErrorMiddleware = {
	middleware(
		error: unknown,
		req: IncomingMessage,
		res: ServerResponse,
		next: (error?: unknown) => void,
	): unknown;
}["middleware"];

/** A list of middleware: see {@link NodeMiddlewareOption}. */
export type NodeMiddlewareList = readonly NodeMiddleware[];

/**
 * Adds an error middleware to a list of middleware.
 *
 * ```ts
 * serve(app, {
 * 	middleware: [
 * 		authenticate,
 * 		errorMiddleware((error, req, res, next) => {
 * 			res.statusCode = 401;
 * 			res.end();
 * 		}),
 * 	],
 * });
 * ```
 *
 * Only exists for the types. In a list of both kinds, TypeScript could not
 * infer the parameter types of a function that is written inline. The
 * function is returned unchanged, and is recognized by its four
 * parameters. All four must be declared, even an unused one.
 */
export function errorMiddleware(
	middleware: NodeErrorMiddleware,
): NodeMiddleware {
	return middleware as unknown as NodeMiddleware;
}

/**
 * Middleware of a server: a list that runs before the app, or a list for
 * before the app and a list for after it.
 */
export type NodeMiddlewareOption =
	| NodeMiddlewareList
	| { before?: NodeMiddlewareList; after?: NodeMiddlewareList };

/**
 * Runs a list of middleware for a request, starting with or without an
 * error, and calls `done` when the last middleware has called `next`. `done`
 * receives the error that no middleware handled, if there is one.
 *
 * Error middleware is skipped while there is no error, and other middleware
 * while there is one. An error that a middleware throws, or that its
 * promise rejects with, counts as an error that it passes to `next`. A
 * second call of `next` does nothing. An error that comes with it goes to
 * `late`.
 */
export function runMiddleware(
	list: NodeMiddlewareList,
	req: IncomingMessage,
	res: ServerResponse,
	error: unknown,
	done: (error: unknown) => void,
	late: (error: unknown) => void,
): void {
	let index = 0;

	const step = (error: unknown): void => {
		let middleware = list[index++];
		// An error is what is not nothing, as it is there: `next(null)` is a
		// call without one.
		while (middleware && middleware.length >= 4 !== (error != null)) {
			middleware = list[index++];
		}

		if (!middleware) {
			done(error);
			return;
		}

		let called = false;
		const next = (error?: unknown): void => {
			if (called) {
				if (error != null) late(error);
				return;
			}
			called = true;
			step(error);
		};

		try {
			const result =
				error != null
					? (middleware as unknown as NodeErrorMiddleware)(
							error,
							req,
							res,
							next,
						)
					: middleware(req, res, next);

			if (
				result &&
				typeof (result as PromiseLike<unknown>).then === "function"
			) {
				(result as PromiseLike<unknown>).then(undefined, (thrown: unknown) =>
					next(asError(thrown)),
				);
			}
		} catch (thrown) {
			next(asError(thrown));
		}
	};

	step(error);
}

// What was thrown, as something that counts as an error for `next`.
function asError(thrown: unknown): unknown {
	return thrown != null
		? thrown
		: new Error("A middleware threw null or undefined", { cause: thrown });
}
