import { randomUUID } from "node:crypto";
import type { FastifyPluginCallbackTypebox } from "@fastify/type-provider-typebox";
import { slugify, toArticle } from "../src/serialize.ts";
import {
	ArticleResponse,
	ArticlesResponse,
	CreateArticleBody,
	Errors,
	FeedQuery,
	ListArticlesQuery,
	SlugParams,
	UpdateArticleBody,
} from "./schemas.ts";

/** Articles: listing, the feed, one article, writing, and favourites. */
export const articles: FastifyPluginCallbackTypebox = (
	fastify,
	_options,
	done,
) => {
	const { conduit } = fastify;

	fastify.get(
		"/articles",
		{
			onRequest: fastify.authenticateOptionally,
			schema: {
				querystring: ListArticlesQuery,
				response: { 200: ArticlesResponse },
			},
		},
		async (request, reply) => {
			const { query, viewer } = request;

			let authorId: string | undefined;
			if (query.author !== undefined) {
				const author = conduit.users.findByUsername(query.author);
				if (!author) return { articles: [], articlesCount: 0 };
				authorId = author.id;
			}

			let favoritedById: string | undefined;
			if (query.favorited !== undefined) {
				const fan = conduit.users.findByUsername(query.favorited);
				if (!fan) return reply.callNotFound();
				favoritedById = fan.id;
			}

			const result = conduit.articles.list({
				tag: query.tag,
				authorId,
				favoritedById,
				limit: clampLimit(query.limit),
				offset: query.offset ?? 0,
			});

			return {
				articles: result.rows.map((row) => toArticle(conduit, row, viewer)),
				articlesCount: result.total,
			};
		},
	);

	fastify.get(
		"/articles/feed",
		{
			onRequest: fastify.authenticate,
			schema: { querystring: FeedQuery, response: { 200: ArticlesResponse } },
		},
		async (request) => {
			const { query } = request;
			const viewer = request.viewer!;
			const result = conduit.articles.feed({
				followerId: viewer.id,
				limit: clampLimit(query.limit),
				offset: query.offset ?? 0,
			});

			return {
				articles: result.rows.map((row) => toArticle(conduit, row, viewer)),
				articlesCount: result.total,
			};
		},
	);

	fastify.get(
		"/articles/:slug",
		{
			onRequest: fastify.authenticateOptionally,
			schema: { params: SlugParams, response: { 200: ArticleResponse } },
		},
		async (request, reply) => {
			const row = conduit.articles.findBySlug(request.params.slug);
			if (!row) return reply.callNotFound();
			return { article: toArticle(conduit, row, request.viewer) };
		},
	);

	fastify.post(
		"/articles",
		{
			onRequest: fastify.authenticate,
			schema: { body: CreateArticleBody, response: { 201: ArticleResponse } },
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const input = request.body.article;
			const row = conduit.articles.create({
				slug: newSlug(input.title),
				title: input.title,
				description: input.description,
				body: input.body,
				tagList: input.tagList ?? [],
				authorId: viewer.id,
			});

			return reply.code(201).send({ article: toArticle(conduit, row, viewer) });
		},
	);

	fastify.put(
		"/articles/:slug",
		{
			onRequest: fastify.authenticate,
			schema: {
				params: SlugParams,
				body: UpdateArticleBody,
				response: { 200: ArticleResponse, 403: Errors },
			},
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const { slug } = request.params;
			const row = conduit.articles.findBySlug(slug);
			if (!row) return reply.callNotFound();
			if (row.authorId !== viewer.id) {
				return reply.code(403).send({ errors: { article: ["forbidden"] } });
			}

			const input = request.body.article;
			const updated = conduit.articles.update(slug, {
				...input,
				newSlug:
					input.title !== undefined && input.title !== row.title
						? newSlug(input.title)
						: undefined,
			});

			return { article: toArticle(conduit, updated, viewer) };
		},
	);

	fastify.delete(
		"/articles/:slug",
		{
			onRequest: fastify.authenticate,
			schema: { params: SlugParams },
		},
		async (request, reply) => {
			const { slug } = request.params;
			const row = conduit.articles.findBySlug(slug);
			if (!row) return reply.callNotFound();
			if (row.authorId !== request.viewer!.id) {
				return reply.code(403).send({ errors: { article: ["forbidden"] } });
			}

			conduit.articles.delete(slug);
			return reply.send();
		},
	);

	// --- Favourites ---

	fastify.post(
		"/articles/:slug/favorite",
		{
			onRequest: fastify.authenticate,
			schema: {
				params: SlugParams,
				response: { 200: ArticleResponse, 422: Errors },
			},
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const { slug } = request.params;
			const row = conduit.articles.findBySlug(slug);
			if (!row) return reply.callNotFound();
			if (row.authorId === viewer.id) {
				return reply.code(422).send({
					errors: { article: ["cannot favorite your own article"] },
				});
			}

			conduit.favorites.add(viewer.id, slug);
			return { article: toArticle(conduit, row, viewer) };
		},
	);

	fastify.delete(
		"/articles/:slug/favorite",
		{
			onRequest: fastify.authenticate,
			schema: { params: SlugParams, response: { 200: ArticleResponse } },
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const { slug } = request.params;
			const row = conduit.articles.findBySlug(slug);
			if (!row) return reply.callNotFound();

			conduit.favorites.remove(viewer.id, slug);
			return { article: toArticle(conduit, row, viewer) };
		},
	);

	done();
};

const LIMIT_MAX = 20;

function clampLimit(limit: number | undefined): number {
	if (limit === undefined) return LIMIT_MAX;
	return Math.min(Math.max(0, limit), LIMIT_MAX);
}

// The title as a slug, with a few random characters after it, so that two
// articles can have the same title.
function newSlug(title: string): string {
	return `${slugify(title) || "article"}-${randomUUID().slice(0, 8)}`;
}
