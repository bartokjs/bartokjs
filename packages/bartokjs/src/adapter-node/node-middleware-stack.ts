import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * A middleware of Node, as Connect and Express have them: it answers the
 * request, or calls `next()` for what comes after it, or `next(error)`.
 *
 * (Written as a method, which lets a middleware be given whose types are
 * those of Express: its request and response are Node's with more.)
 */
export type NodeMiddleware = {
	middleware(
		req: IncomingMessage,
		res: ServerResponse,
		next: (error?: unknown) => void,
	): unknown;
}["middleware"];

/**
 * A middleware for errors, told from the other kind as Connect and Express
 * tell it: by its four parameters. It is called for an error of a
 * middleware before it, and for nothing else. In a list it is given
 * through {@link errorMiddleware}.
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
 * A middleware for errors as a member of a list.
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
 * It is for the types alone, which could not say what a function written
 * in a list takes if a list had both kinds: the function is returned as it
 * is, and is known for what it is by its four parameters. So all four have
 * to be written, also one that is not used.
 */
export function errorMiddleware(
	middleware: NodeErrorMiddleware,
): NodeMiddleware {
	return middleware as unknown as NodeMiddleware;
}

/**
 * The middleware of a server: a list that runs before the app, or one for
 * before it and one for after it.
 */
export type NodeMiddlewareOption =
	| NodeMiddlewareList
	| { before?: NodeMiddlewareList; after?: NodeMiddlewareList };

/**
 * Runs a list of middleware for a request, starting with an error or
 * without one, and calls `done` when the last has called `next`: with the
 * error that nothing took, if there is one.
 *
 * A middleware for errors is passed by while there is no error, and the
 * others while there is one. What a middleware throws, and a promise of it
 * that rejects, is an error as what it gives to `next` is. A second call of
 * `next` does nothing; an error that comes with it is given to `late`.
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
