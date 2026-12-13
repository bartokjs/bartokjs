import { Elysia, t } from "elysia";
import type { ConduitStore } from "../src/conduit.ts";
import type { Auth } from "./auth.ts";
import { forbidden, notFound } from "./errors.ts";

/**
 * The macros of `auth.ts`, and three more for the routes that change
 * something about one article or one user, and have to know first that it
 * is there, or whose it is. A route that only shows an article or a profile
 * asks the store for the view itself.
 *
 * - `article: true` puts the row of the article that the route's slug names
 *   in the context, as `article`, or answers 404. For a route with `:slug`
 *   in its path.
 * - `ownArticle: true` is the same, and lets only the author of the article
 *   through: without a token it answers 401, to anybody else 403.
 * - `profile: true` puts the row of the user that the route's username
 *   names in the context, as `profile`, or answers 404. For a route with
 *   `:username` in its path.
 */
export const load = (conduit: ConduitStore, auth: Auth) =>
	new Elysia({ name: "conduit/load" })
		.use(auth)
		.macro("article", {
			params: t.Object({ slug: t.String() }),
			async resolve({ params }) {
				const article = await conduit.articles.findBySlug(params.slug);
				if (!article) return notFound();

				return { article };
			},
		})
		.macro("ownArticle", {
			auth: true,
			article: true,
			resolve({ viewer, article }) {
				if (article.authorId !== viewer.id) return forbidden();
			},
		})
		.macro("profile", {
			params: t.Object({ username: t.String() }),
			async resolve({ params }) {
				const profile = await conduit.users.findByUsername(params.username);
				if (!profile) return notFound();

				return { profile };
			},
		});

export type Load = ReturnType<typeof load>;
