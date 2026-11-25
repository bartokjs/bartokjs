import { bartok, empty, json, parseJson, schema } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { forbidden, notFound } from "./errors.ts";
import { AddCommentBody, CommentParams } from "./schemas.ts";
import { toComment } from "./serialize.ts";

/** The comments of an article. */
export const comments = bartok<ConduitContext>()
	.post(
		"/articles/{slug}/comments",
		requireAuth,
		parseJson(AddCommentBody),
		(ctx) => {
			const { slug } = ctx.params;
			if (!ctx.conduit.articles.findBySlug(slug)) return notFound();

			const row = ctx.conduit.comments.create({
				slug,
				body: ctx.body.comment.body,
				authorId: ctx.user.id,
			});

			return json({ comment: toComment(ctx.conduit, row, ctx.user) });
		},
	)

	.get("/articles/{slug}/comments", optionalAuth, (ctx) => {
		const { slug } = ctx.params;
		if (!ctx.conduit.articles.findBySlug(slug)) return notFound();

		return json({
			comments: ctx.conduit.comments
				.list(slug)
				.map((row) => toComment(ctx.conduit, row, ctx.user)),
		});
	})

	.delete(
		"/articles/{slug}/comments/{id}",
		requireAuth,
		schema({ params: CommentParams }),
		(ctx) => {
			const { slug, id } = ctx.params;
			const row = ctx.conduit.comments.findById(id);
			if (!row || row.slug !== slug) return notFound();
			if (row.authorId !== ctx.user.id) return forbidden();

			ctx.conduit.comments.delete(id);
			return empty({ status: 200 });
		},
	);
