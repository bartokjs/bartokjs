import type { Context, Next } from "hono";
import type { ArticleRow, UserRow } from "../src/conduit.ts";
import type { Env } from "./env.ts";

// Middleware for the routes that change something about one article or one
// user, and have to know first that it is there, or whose it is. A route
// lists the one it needs, after the middleware that says who is asking. A
// route that only shows an article or a profile asks the store for the
// view itself.
//
// They are plain functions, as those of `auth.ts` are and for the same
// reason: what they answer is then in the types of the routes.

/**
 * Puts the row of the article that the route's slug names in the context,
 * as `c.var.article`, or answers 404. For a route with `:slug` in its path.
 */
export const loadArticle = async (
	c: Context<Env & { Variables: { article: ArticleRow } }, string>,
	next: Next,
) => {
	const article = await c.var.conduit.articles.findBySlug(
		c.req.param("slug") ?? "",
	);
	if (!article) return c.notFound();

	c.set("article", article);
	await next();
};

/**
 * The same, and lets only the author of the article through: anybody else
 * gets a 403. Comes after `requireAuth`.
 */
export const loadOwnArticle = async (
	c: Context<
		Env & { Variables: { article: ArticleRow; viewer: UserRow } },
		string
	>,
	next: Next,
) => {
	const article = await c.var.conduit.articles.findBySlug(
		c.req.param("slug") ?? "",
	);
	if (!article) return c.notFound();
	if (article.authorId !== c.var.viewer.id) {
		return c.json({ errors: { article: ["forbidden"] } }, 403);
	}

	c.set("article", article);
	await next();
};

/**
 * Puts the row of the user that the route's username names in the context,
 * as `c.var.profile`, or answers 404. For a route with `:username` in its
 * path.
 */
export const loadProfile = async (
	c: Context<Env & { Variables: { profile: UserRow } }, string>,
	next: Next,
) => {
	const profile = await c.var.conduit.users.findByUsername(
		c.req.param("username") ?? "",
	);
	if (!profile) return c.notFound();

	c.set("profile", profile);
	await next();
};
