import { bartok, empty, json, parseJson, schema } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { forbidden, notFound } from "./errors.ts";
import { loadArticle } from "./load.ts";
import { AddCommentBody, CommentParams } from "./schemas.ts";
import { toComment } from "./serialize.ts";

/** The comments of an article. */
export const comments = bartok<ConduitContext>()
	.post(
		"/articles/{slug}/comments",
		requireAuth,
		loadArticle,
		parseJson(AddCommentBody),
		async (ctx) => {
			const row = await ctx.conduit.comments.create({
				slug: ctx.article.slug,
				body: ctx.body.comment.body,
				authorId: ctx.user.id,
			});

			// Its author is the one who asks, and nobody follows themselves.
			const author = { ...ctx.user, following: false };
			return json({ comment: toComment({ ...row, author }) });
		},
	)

	.get("/articles/{slug}/comments", optionalAuth, loadArticle, async (ctx) => {
		const rows = await ctx.conduit.comments.list(
			ctx.article.slug,
			ctx.user?.id ?? null,
		);

		return json({ comments: rows.map(toComment) });
	})

	.delete(
		"/articles/{slug}/comments/{id}",
		requireAuth,
		schema({ params: CommentParams }),
		async (ctx) => {
			const { slug, id } = ctx.params;
			const row = await ctx.conduit.comments.findById(id);
			if (!row || row.slug !== slug) return notFound();
			if (row.authorId !== ctx.user.id) return forbidden();

			await ctx.conduit.comments.delete(id);
			return empty({ status: 200 });
		},
	);
