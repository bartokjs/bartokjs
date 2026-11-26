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

	// An article as the API shows it to the one who asks, or `null`. After a
	// change it is asked for again: the store has it with its author and its
	// favourites, and between the change and the question somebody else may
	// have deleted it.
	async function viewOf(slug: string, viewerId: string | null) {
		const view = await conduit.articles.view(slug, viewerId);
		return view && toArticle(view);
	}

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
				const author = await conduit.users.findByUsername(query.author);
				if (!author) return { articles: [], articlesCount: 0 };
				authorId = author.id;
			}

			let favoritedById: string | undefined;
			if (query.favorited !== undefined) {
				const fan = await conduit.users.findByUsername(query.favorited);
				if (!fan) return reply.callNotFound();
				favoritedById = fan.id;
			}

			const page = await conduit.articles.list(
				{
					tag: query.tag,
					authorId,
					favoritedById,
					limit: clampLimit(query.limit),
					offset: query.offset ?? 0,
				},
				viewer?.id ?? null,
			);

			return {
				articles: page.rows.map(toArticle),
				articlesCount: page.total,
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
			const page = await conduit.articles.feed(
				{ limit: clampLimit(query.limit), offset: query.offset ?? 0 },
				request.viewer!.id,
			);

			return {
				articles: page.rows.map(toArticle),
				articlesCount: page.total,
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
			const article = await viewOf(
				request.params.slug,
				request.viewer?.id ?? null,
			);
			if (!article) return reply.callNotFound();

			return { article };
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
			const row = await conduit.articles.create({
				slug: newSlug(input.title),
				title: input.title,
				description: input.description,
				body: input.body,
				tagList: input.tagList ?? [],
				authorId: viewer.id,
			});

			const article = await viewOf(row.slug, viewer.id);
			if (!article) return reply.callNotFound();

			return reply.code(201).send({ article });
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
		async (request, reply) => {
			const current = request.article!;
			const input = request.body.article;
			const updated = await conduit.articles.update(current.slug, {
				...input,
				newSlug:
					input.title !== undefined && input.title !== current.title
						? newSlug(input.title)
						: undefined,
			});

			const article = await viewOf(updated.slug, request.viewer!.id);
			if (!article) return reply.callNotFound();

			return { article };
		},
	);

	fastify.delete(
		"/articles/:slug",
		{
			onRequest: [fastify.authenticate, fastify.loadOwnArticle],
			schema: { params: SlugParams },
		},
		async (request, reply) => {
			await conduit.articles.delete(request.article!.slug);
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
			const current = request.article!;
			if (current.authorId === viewer.id) {
				return reply.code(422).send({
					errors: { article: ["cannot favorite your own article"] },
				});
			}

			await conduit.favorites.add(viewer.id, current.slug);
			const article = await viewOf(current.slug, viewer.id);
			if (!article) return reply.callNotFound();

			return { article };
		},
	);

	fastify.delete(
		"/articles/:slug/favorite",
		{
			onRequest: [fastify.authenticate, fastify.loadArticle],
			schema: { params: SlugParams, response: { 200: ArticleResponse } },
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const current = request.article!;
			await conduit.favorites.remove(viewer.id, current.slug);
			const article = await viewOf(current.slug, viewer.id);
			if (!article) return reply.callNotFound();

			return { article };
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
