// What the guide's examples import as "./auth.ts".
import { chain, empty, text } from "bartokjs";
import { findUser } from "./users.ts";

/** Lets only the admin through. */
export const adminOnly = chain().beforeHandler((ctx) => {
	if (ctx.request.headers.get("authorization") !== "admin") {
		return text("Sign in first", { status: 401 });
	}
});

/** Lets only a user through. After it, `ctx.user` is the user. */
export const authenticated = chain().derive(
	"user",
	(ctx) => findUser(ctx.request) ?? empty({ status: 401 }),
);
