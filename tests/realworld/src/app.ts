import { bartok, json } from "@bartokjs/bartok";
import { articles } from "./articles.ts";
import { comments } from "./comments.ts";
import { UniqueViolation } from "./conduit.ts";
import type { ConduitContext } from "./context.ts";
import { errors, realworldErrors } from "./errors.ts";
import { profiles } from "./profiles.ts";
import { users } from "./users.ts";

/**
 * The API of the RealWorld app. It is an app of its own: whoever uses it
 * provides the store and the secret through the context.
 *
 * Each part of the API is a module with a chain of its own, and they are put
 * together here. What is said before them applies to all of them: what
 * errors look like, and what to answer when the store finds a name taken.
 */
export const api = bartok<ConduitContext>()
	.use(realworldErrors)

	// The store throws when a name, an address or a slug is taken.
	.onError((error) => {
		if (!(error instanceof UniqueViolation)) return;
		return errors(
			422,
			Object.fromEntries(
				error.fields.map((field) => [field, ["is already taken"]]),
			),
		);
	})

	.use(users)
	.use(profiles)
	.use(articles)
	.use(comments)

	.get("/tags", async (ctx) =>
		json({ tags: await ctx.conduit.tags.popularityOrdered() }),
	);
