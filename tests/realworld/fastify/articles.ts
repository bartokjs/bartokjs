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
			onRequest: [fastify.authenticateOptionally, fastify.loadArticle],
			schema: { params: SlugParams, response: { 200: ArticleResponse } },
		},
		async (request) => ({
			article: toArticle(conduit, request.article!, request.viewer),
		}),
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
			// In `onRequest`, so before the body is read: nobody else's
			// article gets that far.
			onRequest: [fastify.authenticate, fastify.loadOwnArticle],
			schema: {
				params: SlugParams,
				body: UpdateArticleBody,
				response: { 200: ArticleResponse, 403: Errors },
			},
		},
		async (request) => {
			const article = request.article!;
			const input = request.body.article;
			const updated = conduit.articles.update(article.slug, {
				...input,
				newSlug:
					input.title !== undefined && input.title !== article.title
						? newSlug(input.title)
						: undefined,
			});

			return { article: toArticle(conduit, updated, request.viewer) };
		},
	);

	fastify.delete(
		"/articles/:slug",
		{
			onRequest: [fastify.authenticate, fastify.loadOwnArticle],
			schema: { params: SlugParams },
		},
		async (request, reply) => {
			conduit.articles.delete(request.article!.slug);
			return reply.send();
		},
	);

	// --- Favourites ---

	fastify.post(
		"/articles/:slug/favorite",
		{
			onRequest: [fastify.authenticate, fastify.loadArticle],
			schema: {
				params: SlugParams,
				response: { 200: ArticleResponse, 422: Errors },
			},
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const article = request.article!;
			if (article.authorId === viewer.id) {
				return reply.code(422).send({
					errors: { article: ["cannot favorite your own article"] },
				});
			}

			conduit.favorites.add(viewer.id, article.slug);
			return { article: toArticle(conduit, article, viewer) };
		},
	);

	fastify.delete(
		"/articles/:slug/favorite",
		{
			onRequest: [fastify.authenticate, fastify.loadArticle],
			schema: { params: SlugParams, response: { 200: ArticleResponse } },
		},
		async (request) => {
			const viewer = request.viewer!;
			const article = request.article!;
			conduit.favorites.remove(viewer.id, article.slug);
			return { article: toArticle(conduit, article, viewer) };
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
