import { compose, fail, type BaseContext } from "@bartokjs/bartok";
import type { Db, User } from "./db.ts";

/** Who is asking, if they say: `ctx.user` is a user or `null`. */
export const session = compose<BaseContext & { db: Db }>().derive(
	"user",
	(ctx): User | null => {
		const header = ctx.request.headers.get("authorization");
		return header?.startsWith("Bearer ")
			? ctx.db.users.byToken(header.slice(7))
			: null;
	},
);

/** Lets only a user through. After it, `ctx.user` is a user. */
export const loggedIn = compose<{ user: User | null }>().refine(
	"user",
	(ctx) => ctx.user ?? fail(ctx, "unauthorized", 401, undefined),
);
