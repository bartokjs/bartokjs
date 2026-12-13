import { status } from "elysia";

/**
 * An error response in the envelope of the RealWorld API:
 * `{ errors: { field: ["message", ...] } }`.
 */
export function errors<const Status extends number>(
	code: Status,
	fields: Record<string, string[]>,
) {
	return status(code, { errors: fields });
}

/**
 * There is no such article, user or comment. With an empty body, which has
 * to be said: without one, Elysia writes the name of the status.
 */
export function notFound() {
	return status(404, "");
}

/** It is somebody else's. */
export function forbidden() {
	return errors(403, { article: ["forbidden"] });
}
