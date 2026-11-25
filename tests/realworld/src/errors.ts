import { empty, errorMap, json, type SchemaIssue } from "@bartokjs/bartok";
import type { ApiErrors } from "./types.ts";

/**
 * The errors that the framework and its plugins raise, and the app's own
 * that occur in more than one place, in the envelope of the RealWorld API:
 * `{ errors: { field: ["message", ...] } }`.
 *
 * The errors of single routes (a wrong password) are answered by the routes
 * themselves.
 */
export const realworldErrors = errorMap({
	schemaMismatch: ({ input, issues }) => {
		const fields: Record<string, string[]> = {};
		if (issues.length === 0) fields[input] = ["is invalid"];
		for (const issue of issues) {
			(fields[fieldOf(issue, input)] ??= []).push(issue.message);
		}
		return errors(422, fields);
	},
	invalidJson: () => errors(400, { body: ["is not valid JSON"] }),
	unsupportedMediaType: () =>
		errors(415, { body: ["has an unsupported content type"] }),
	payloadTooLarge: () => errors(413, { body: ["is too large"] }),

	// Raised by the app itself.
	unauthenticated: () => errors(401, { auth: ["unauthenticated"] }),
});

/** An error response in the envelope of the RealWorld API. */
export function errors<const Status extends number>(
	status: Status,
	fields: Record<string, string[]>,
) {
	return json<ApiErrors, Status>({ errors: fields }, { status });
}

// The last key on the way to what is wrong, or the part of the request.
function fieldOf(issue: SchemaIssue, fallback: string): string {
	const last = issue.path?.at(-1);
	if (last === undefined) return fallback;
	return String(typeof last === "object" ? last.key : last);
}

/** There is no such article, user or comment. */
export function notFound() {
	return empty({ status: 404 });
}

/** It is somebody else's. */
export function forbidden() {
	return errors(403, { article: ["forbidden"] });
}
