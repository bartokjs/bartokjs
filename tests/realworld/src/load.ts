import { compose } from "@bartokjs/bartok";
import type { UserRow } from "./conduit.ts";
import type { ConduitContext } from "./context.ts";
import { forbidden, notFound } from "./errors.ts";

// Chains for the routes that change something about one article or one
// user, and have to know first that it is there, or whose it is. A route
// lists the one it needs, after the chain that says who is asking. A route
// that only shows an article or a profile asks the store for the view
// itself: that is one query, and it says by itself whether it found any.

/**
 * Puts the row of the article that the route's slug names in the context,
 * as `ctx.article`, or answers 404. For a route with `{slug}` in its
 * pattern.
 */
export const loadArticle = compose<
	ConduitContext & { params: { slug: string } }
>().derive(
	"article",
	async (ctx) =>
		(await ctx.conduit.articles.findBySlug(ctx.params.slug)) ?? notFound(),
);

/**
 * The same, and lets only the author of the article through: anybody else
 * gets a 403. Comes after `requireAuth`.
 */
export const loadOwnArticle = compose<
	ConduitContext & { params: { slug: string }; user: UserRow }
>()
	.use(loadArticle)
	.beforeHandler((ctx) =>
		ctx.article.authorId === ctx.user.id ? undefined : forbidden(),
	);

/**
 * Puts the row of the user that the route's username names in the context,
 * as `ctx.profile`, or answers 404. For a route with `{username}` in its
 * pattern.
 */
export const loadProfile = compose<
	ConduitContext & { params: { username: string } }
>().derive(
	"profile",
	async (ctx) =>
		(await ctx.conduit.users.findByUsername(ctx.params.username)) ?? notFound(),
);
