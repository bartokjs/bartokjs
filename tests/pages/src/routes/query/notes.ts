import { refused, serverMutation, serverQuery } from "@bartokjs/pages";
import type { StandardSchema } from "bartokjs";
import type { Levels } from "../../routes.react.gen.ts";

type Ctx = Levels["query/layout"]["ctx"];

const Text: StandardSchema<{ text: string }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const text = (value as { text?: unknown } | undefined)?.text;
			return typeof text === "string"
				? { value: { text } }
				: { issues: [{ message: "A text is needed", path: ["text"] }] };
		},
	},
};

/**
 * The reader's notes. A function of the server's own: a load calls it, and
 * so does the query below, which is the browser's to call.
 */
export function notesOf(ctx: Pick<Ctx, "cookie">): string[] {
	try {
		const kept: unknown = JSON.parse(ctx.cookie.get("notes") ?? "[]");
		return Array.isArray(kept) ? kept.map(String) : [];
	} catch {
		return [];
	}
}

// Behind the layout of this folder, whose hooks give the jar.
export const notes = serverQuery((ctx: Ctx) => notesOf(ctx));

// Asked with a value: an address, and a key, for each.
export const found = serverQuery(Text, (ctx: Ctx, input) => ({
	word: input.text,
	notes: notesOf(ctx).filter((note) => note.includes(input.text)),
}));

export const addNote = serverMutation(Text, (ctx: Ctx, input) => {
	if (input.text === "") return refused(422, "A note says something");
	const all = [...notesOf(ctx), input.text];
	ctx.cookie.set("notes", JSON.stringify(all));
	return { count: all.length };
});

export const clearNotes = serverMutation((ctx: Ctx) => {
	ctx.cookie.delete("notes");
});
