import { errorMap, json } from "bartokjs";

// The app's own errors: each is a function that returns the response, and
// the handlers call it.

export function unauthorized() {
	return json(
		{ error: "unauthorized" },
		{ status: 401, headers: { "www-authenticate": "Bearer" } },
	);
}

export function noteNotFound(id: number) {
	return json({ error: "note_not_found", id }, { status: 404 });
}

export function notYourNote() {
	return json({ error: "forbidden" }, { status: 403 });
}

/**
 * The responses for the errors that Bartok's parsers fail with by name, in
 * the same shape as the app's own.
 *
 * What is answered when no route fits a request is not here: see
 * `onNoRoute` in app.ts.
 */
export const apiErrors = errorMap({
	invalidJson: () => json({ error: "invalid_json" }, { status: 400 }),
	payloadTooLarge: ({ maxSize }) =>
		json({ error: "too_large", maxSize }, { status: 413 }),
	unsupportedMediaType: ({ accepted }) =>
		json({ error: "unsupported_media_type", accepted }, { status: 415 }),
	schemaMismatch: ({ input, issues }) =>
		json(
			{
				error: "invalid",
				in: input,
				fields: issues.map((issue) => ({
					path: (issue.path ?? [])
						.map((part) => String(typeof part === "object" ? part.key : part))
						.join("."),
					message: issue.message,
				})),
			},
			{ status: 422 },
		),
});
