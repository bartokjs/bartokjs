import { Hono } from "hono";
import { toComment } from "../src/serialize.ts";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { Env } from "./env.ts";
import { loadArticle } from "./load.ts";
import { AddCommentBody, CommentParams } from "./schemas.ts";
import { validate } from "./validate.ts";

/** The comments of an article. */
export const comments = new Hono<Env>()
	.post(
		"/articles/:slug/comments",
		requireAuth,
		loadArticle,
		validate("json", AddCommentBody),
		async (c) => {
			const { viewer } = c.var;
			const row = await c.var.conduit.comments.create({
				slug: c.var.article.slug,
				body: c.req.valid("json").comment.body,
				authorId: viewer.id,
			});

			// Its author is the one who asks, and nobody follows themselves.
			const author = { ...viewer, following: false };
			return c.json({ comment: toComment({ ...row, author }) }, 200);
		},
	)

	.get("/articles/:slug/comments", optionalAuth, loadArticle, async (c) => {
		const rows = await c.var.conduit.comments.list(
			c.var.article.slug,
			c.var.viewer?.id ?? null,
		);

		return c.json({ comments: rows.map(toComment) }, 200);
	})

	.delete(
		"/articles/:slug/comments/:id",
		requireAuth,
		validate("param", CommentParams),
		async (c) => {
			const { slug, id } = c.req.valid("param");
			const row = await c.var.conduit.comments.findById(id);
			if (!row || row.slug !== slug) return c.notFound();
			if (row.authorId !== c.var.viewer.id) {
				return c.json({ errors: { article: ["forbidden"] } }, 403);
			}

			await c.var.conduit.comments.delete(id);
			return c.body(null, 200);
		},
	);
