import {
	bartok,
	empty,
	fail,
	json,
	parseJson,
	schema,
	type BaseContext,
} from "@bartokjs/bartok";
import { z } from "zod";
import { loggedIn, session } from "./auth.ts";
import type { Db } from "./db.ts";

const Page = z.preprocess(
	(raw) => Object.fromEntries(new URLSearchParams(raw as string)),
	z.object({
		limit: z.coerce.number().int().min(1).max(50).default(20),
		offset: z.coerce.number().int().min(0).default(0),
	}),
);

const NoteId = z.object({ id: z.coerce.number().int() });

const NewNote = z.object({
	title: z.string().min(1).max(200),
	body: z.string(),
});

/**
 * The notes. An app of its own: it needs a database in the context and
 * nothing else, so it can be tested alone and used by any app that has one.
 */
export const notes = bartok<BaseContext & { db: Db }>()
	.use(session)

	.get("/notes", schema({ query: Page }), (ctx) =>
		json(ctx.db.notes.list(ctx.query)),
	)

	.get("/notes/{id}", schema({ params: NoteId }), (ctx) => {
		const note = ctx.db.notes.get(ctx.params.id);
		return note
			? json(note)
			: fail(ctx, "noteNotFound", 404, { id: ctx.params.id });
	})

	// From here on, only for a user.
	.use(loggedIn)

	.post("/notes", parseJson(), schema({ body: NewNote }), (ctx) =>
		json(ctx.db.notes.create(ctx.user.id, ctx.body), { status: 201 }),
	)

	.delete("/notes/{id}", schema({ params: NoteId }), (ctx) => {
		const note = ctx.db.notes.get(ctx.params.id);
		if (!note) return fail(ctx, "noteNotFound", 404, { id: ctx.params.id });
		if (note.authorId !== ctx.user.id) {
			return fail(ctx, "notYourNote", 403, undefined);
		}

		ctx.db.notes.delete(note.id);
		return empty();
	});
