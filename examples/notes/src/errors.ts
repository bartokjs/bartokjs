import { errorMap, json } from "@bartokjs/bartok";

/**
 * What every error of the API looks like, in one place. The first four are
 * raised by Bartok's plugins; the rest are the app's own, raised in the
 * handlers with `fail`.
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

	unauthorized: () =>
		json(
			{ error: "unauthorized" },
			{ status: 401, headers: { "www-authenticate": "Bearer" } },
		),
	noteNotFound: ({ id }: { id: number }) =>
		json({ error: "note_not_found", id }, { status: 404 }),
	notYourNote: () => json({ error: "forbidden" }, { status: 403 }),
});
