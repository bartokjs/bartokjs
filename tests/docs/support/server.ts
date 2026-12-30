// What "Bartok in five minutes" imports as "./server.ts": the app of its
// third part.
import { bartok, chain, empty, json, text } from "bartokjs";
import { createDb } from "./db.ts";
import { findUser, type User } from "./users.ts";

const loggedIn = chain<{ user: User | null }>().refine(
	"user",
	(ctx) => ctx.user ?? empty({ status: 401 }),
);

export const app = bartok()
	.decorate("db", createDb())
	.derive("user", (ctx) => findUser(ctx.request))
	.useGroup((group) =>
		group
			.use(loggedIn)
			.get("/links", async (ctx) =>
				json(await ctx.db.links.list(ctx.user.name)),
			)
			.delete("/links/{id}", async (ctx) => {
				const removed = await ctx.db.links.remove(ctx.params.id, ctx.user.name);

				return removed
					? empty()
					: json({ error: "link_not_found" }, { status: 404 });
			}),
	)
	.get("/", (ctx) => text(ctx.user ? `Hello, ${ctx.user.name}` : "Hello"));
