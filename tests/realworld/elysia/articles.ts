import { randomUUID } from "node:crypto";
import { Elysia } from "elysia";
import type { ConduitStore } from "../src/conduit.ts";
import { slugify, toArticle } from "../src/serialize.ts";
import { errors, notFound } from "./errors.ts";
import type { Load } from "./load.ts";
import {
	CreateArticleBody,
	FeedQuery,
	ListArticlesQuery,
	UpdateArticleBody,
} from "./schemas.ts";

/** Articles: listing, the feed, one article, writing, and favourites. */
export const articles = (conduit: ConduitStore, load: Load) => {
	// An article as the API shows it to the one who asks, or `null`. After
	// a change it is asked for again: the store has it with its author and
	// its favourites, and between the change and the question somebody
	// else may have deleted it.
	async function viewOf(slug: string, viewerId: string | null) {
		const view = await conduit.articles.view(slug, viewerId);
		return view && toArticle(view);
	}

	return (
		new Elysia()
			.use(load)

			.get(
				"/articles",
				async ({ query, viewer }) => {
					let authorId: string | undefined;
					if (query.author !== undefined) {
						const author = await conduit.users.findByUsername(query.author);
						if (!author) return { articles: [], articlesCount: 0 };
						authorId = author.id;
					}

					let favoritedById: string | undefined;
					if (query.favorited !== undefined) {
						const fan = await conduit.users.findByUsername(query.favorited);
						if (!fan) return notFound();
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
				{ optionalAuth: true, query: ListArticlesQuery },
			)

			.get(
				"/articles/feed",
				async ({ query, viewer }) => {
					const page = await conduit.articles.feed(
						{ limit: clampLimit(query.limit), offset: query.offset ?? 0 },
						viewer.id,
					);

					return {
						articles: page.rows.map(toArticle),
						articlesCount: page.total,
					};
				},
				{ auth: true, query: FeedQuery },
			)

			.get(
				"/articles/:slug",
				async ({ params, viewer }) => {
					const article = await viewOf(params.slug, viewer?.id ?? null);
					if (!article) return notFound();

					return { article };
				},
				{ optionalAuth: true },
			)

			.post(
				"/articles",
				async ({ body, viewer, status }) => {
					const input = body.article;
					const row = await conduit.articles.create({
						slug: newSlug(input.title),
						title: input.title,
						description: input.description,
						body: input.body,
						tagList: input.tagList ?? [],
						authorId: viewer.id,
					});

					const article = await viewOf(row.slug, viewer.id);
					if (!article) return notFound();

					return status(201, { article });
				},
				{ auth: true, body: CreateArticleBody },
			)

			.put(
				"/articles/:slug",
				async ({ body, viewer, article: current }) => {
					const input = body.article;
					const updated = await conduit.articles.update(current.slug, {
						...input,
						newSlug:
							input.title !== undefined && input.title !== current.title
								? newSlug(input.title)
								: undefined,
					});

					const article = await viewOf(updated.slug, viewer.id);
					if (!article) return notFound();

					return { article };
				},
				{ ownArticle: true, body: UpdateArticleBody },
			)

			.delete(
				"/articles/:slug",
				async ({ article }) => {
					await conduit.articles.delete(article.slug);
					return "";
				},
				{ ownArticle: true },
			)

			// --- Favourites ---

			.post(
				"/articles/:slug/favorite",
				async ({ viewer, article: current }) => {
					if (current.authorId === viewer.id) {
						return errors(422, {
							article: ["cannot favorite your own article"],
						});
					}

					await conduit.favorites.add(viewer.id, current.slug);
					const article = await viewOf(current.slug, viewer.id);
					if (!article) return notFound();

					return { article };
				},
				{ auth: true, article: true },
			)

			.delete(
				"/articles/:slug/favorite",
				async ({ viewer, article: current }) => {
					await conduit.favorites.remove(viewer.id, current.slug);
					const article = await viewOf(current.slug, viewer.id);
					if (!article) return notFound();

					return { article };
				},
				{ auth: true, article: true },
			)
	);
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
