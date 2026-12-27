import { chain, type BaseContext } from "bartokjs";
import type { Db, User } from "./db.ts";
import { unauthorized } from "./errors.ts";

/** Who is asking, if they say: `ctx.user` is a user or `null`. */
export const session = chain<BaseContext & { db: Db }>().derive(
	"user",
	(ctx): User | null => {
		const header = ctx.request.headers.get("authorization");
		return header?.startsWith("Bearer ")
			? ctx.db.users.byToken(header.slice(7))
			: null;
	},
);

/** Lets only a user through. After it, `ctx.user` is a user. */
export const loggedIn = chain<{ user: User | null }>().refine(
	"user",
	(ctx) => ctx.user ?? unauthorized(),
);
