// What the examples of "A faster route matcher" import as "./app.ts". The
// file beside it, `matcher.gen.ts`, was written from these routes with
// `writeRouteMatcher()`: write it again when they change.
import { bartok, json, text } from "bartokjs";

export const app = bartok()
	.get("/", () => text("Hello"))
	.get("/links", () => json([]))
	.get("/links/{id}", (ctx) => json({ id: ctx.params.id }));
