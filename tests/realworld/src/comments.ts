import { bartok, empty, json, parseJson, schema } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { forbidden, notFound } from "./errors.ts";
import { AddCommentBody } from "./schemas.ts";
import { toComment } from "./serialize.ts";

/** The comments of an article. */
export const comments = bartok<ConduitContext>()
	.post(
		"/api/articles/{slug}/comments",
		requireAuth,
		parseJson(),
		schema({ body: AddCommentBody }),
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

	.get("/api/articles/{slug}/comments", optionalAuth, (ctx) => {
		const { slug } = ctx.params;
		if (!ctx.conduit.articles.findBySlug(slug)) return notFound();

		return json({
			comments: ctx.conduit.comments
				.list(slug)
				.map((row) => toComment(ctx.conduit, row, ctx.user)),
		});
	})

	.delete("/api/articles/{slug}/comments/{id}", requireAuth, (ctx) => {
		const id = Number(ctx.params.id);
		const row = Number.isFinite(id) ? ctx.conduit.comments.findById(id) : null;
		if (!row || row.slug !== ctx.params.slug) return notFound();
		if (row.authorId !== ctx.user.id) return forbidden();

		ctx.conduit.comments.delete(id);
		return empty({ status: 200 });
	});
