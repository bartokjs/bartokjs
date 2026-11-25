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
			onRequest: fastify.authenticate,
			schema: {
				params: SlugParams,
				body: AddCommentBody,
				response: { 200: CommentResponse },
			},
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const { slug } = request.params;
			if (!conduit.articles.findBySlug(slug)) return reply.callNotFound();

			const row = conduit.comments.create({
				slug,
				body: request.body.comment.body,
				authorId: viewer.id,
			});

			return { comment: toComment(conduit, row, viewer) };
		},
	);

	fastify.get(
		"/articles/:slug/comments",
		{
			onRequest: fastify.authenticateOptionally,
			schema: { params: SlugParams, response: { 200: CommentsResponse } },
		},
		async (request, reply) => {
			const { slug } = request.params;
			if (!conduit.articles.findBySlug(slug)) return reply.callNotFound();

			return {
				comments: conduit.comments
					.list(slug)
					.map((row) => toComment(conduit, row, request.viewer)),
			};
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
			const row = conduit.comments.findById(id);
			if (!row || row.slug !== slug) return reply.callNotFound();
			if (row.authorId !== request.viewer!.id) {
				return reply.code(403).send({ errors: { article: ["forbidden"] } });
			}

			conduit.comments.delete(id);
			return reply.send();
		},
	);

	done();
};
