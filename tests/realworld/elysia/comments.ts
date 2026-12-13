import { Elysia } from "elysia";
import type { ConduitStore } from "../src/conduit.ts";
import { toComment } from "../src/serialize.ts";
import { forbidden, notFound } from "./errors.ts";
import type { Load } from "./load.ts";
import { AddCommentBody, CommentParams } from "./schemas.ts";

/** The comments of an article. */
export const comments = (conduit: ConduitStore, load: Load) =>
	new Elysia()
		.use(load)

		.post(
			"/articles/:slug/comments",
			async ({ body, viewer, article }) => {
				const row = await conduit.comments.create({
					slug: article.slug,
					body: body.comment.body,
					authorId: viewer.id,
				});

				// Its author is the one who asks, and nobody follows themselves.
				const author = { ...viewer, following: false };
				return { comment: toComment({ ...row, author }) };
			},
			{ auth: true, article: true, body: AddCommentBody },
		)

		.get(
			"/articles/:slug/comments",
			async ({ viewer, article }) => {
				const rows = await conduit.comments.list(
					article.slug,
					viewer?.id ?? null,
				);

				return { comments: rows.map(toComment) };
			},
			{ optionalAuth: true, article: true },
		)

		.delete(
			"/articles/:slug/comments/:id",
			async ({ params, viewer }) => {
				const { slug } = params;
				const id = Number(params.id);
				const row = await conduit.comments.findById(id);
				if (!row || row.slug !== slug) return notFound();
				if (row.authorId !== viewer.id) return forbidden();

				await conduit.comments.delete(id);
				return "";
			},
			{ auth: true, params: CommentParams },
		);
