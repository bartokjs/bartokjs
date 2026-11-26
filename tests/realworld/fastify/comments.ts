import type { FastifyPluginCallbackTypebox } from "@fastify/type-provider-typebox";
import { toComment } from "../src/serialize.ts";
import {
	AddCommentBody,
	CommentParams,
	CommentResponse,
	CommentsResponse,
	SlugParams,
} from "./schemas.ts";

/** The comments of an article. */
export const comments: FastifyPluginCallbackTypebox = (
	fastify,
	_options,
	done,
) => {
	const { conduit } = fastify;

	fastify.post(
		"/articles/:slug/comments",
		{
			onRequest: [fastify.authenticate, fastify.loadArticle],
			schema: {
				params: SlugParams,
				body: AddCommentBody,
				response: { 200: CommentResponse },
			},
		},
		async (request) => {
			const viewer = request.viewer!;
			const row = await conduit.comments.create({
				slug: request.article!.slug,
				body: request.body.comment.body,
				authorId: viewer.id,
			});

			// Its author is the one who asks, and nobody follows themselves.
			const author = { ...viewer, following: false };
			return { comment: toComment({ ...row, author }) };
		},
	);

	fastify.get(
		"/articles/:slug/comments",
		{
			onRequest: [fastify.authenticateOptionally, fastify.loadArticle],
			schema: { params: SlugParams, response: { 200: CommentsResponse } },
		},
		async (request) => {
			const rows = await conduit.comments.list(
				request.article!.slug,
				request.viewer?.id ?? null,
			);

			return { comments: rows.map(toComment) };
		},
	);

	fastify.delete(
		"/articles/:slug/comments/:id",
		{
			onRequest: fastify.authenticate,
			schema: { params: CommentParams },
		},
		async (request, reply) => {
			const { slug, id } = request.params;
			const row = await conduit.comments.findById(id);
			if (!row || row.slug !== slug) return reply.callNotFound();
			if (row.authorId !== request.viewer!.id) {
				return reply.code(403).send({ errors: { article: ["forbidden"] } });
			}

			await conduit.comments.delete(id);
			return reply.send();
		},
	);

	done();
};
