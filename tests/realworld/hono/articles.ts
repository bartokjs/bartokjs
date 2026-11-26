import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { ConduitStore } from "../src/conduit.ts";
import { slugify, toArticle } from "../src/serialize.ts";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { Env } from "./env.ts";
import { loadArticle, loadOwnArticle } from "./load.ts";
import {
	CreateArticleBody,
	FeedQuery,
	ListArticlesQuery,
	UpdateArticleBody,
} from "./schemas.ts";
import { validate } from "./validate.ts";

/** Articles: listing, the feed, one article, writing, and favourites. */
export const articles = new Hono<Env>()
	.get(
		"/articles",
		optionalAuth,
		validate("query", ListArticlesQuery),
		async (c) => {
			const { conduit, viewer } = c.var;
			const query = c.req.valid("query");

			let authorId: string | undefined;
			if (query.author !== undefined) {
				const author = await conduit.users.findByUsername(query.author);
				if (!author) return c.json({ articles: [], articlesCount: 0 }, 200);
				authorId = author.id;
			}

			let favoritedById: string | undefined;
			if (query.favorited !== undefined) {
				const fan = await conduit.users.findByUsername(query.favorited);
				if (!fan) return c.notFound();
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

			return c.json(
				{
					articles: page.rows.map(toArticle),
					articlesCount: page.total,
				},
				200,
			);
		},
	)

	.get(
		"/articles/feed",
		requireAuth,
		validate("query", FeedQuery),
		async (c) => {
			const query = c.req.valid("query");
			const page = await c.var.conduit.articles.feed(
				{ limit: clampLimit(query.limit), offset: query.offset ?? 0 },
				c.var.viewer.id,
			);

			return c.json(
				{
					articles: page.rows.map(toArticle),
					articlesCount: page.total,
				},
				200,
			);
		},
	)

	.get("/articles/:slug", optionalAuth, async (c) => {
		const article = await viewOf(
			c.var.conduit,
			c.req.param("slug"),
			c.var.viewer?.id ?? null,
		);
		if (!article) return c.notFound();

		return c.json({ article }, 200);
	})

	.post(
		"/articles",
		requireAuth,
		validate("json", CreateArticleBody),
		async (c) => {
			const { conduit, viewer } = c.var;
			const input = c.req.valid("json").article;
			const row = await conduit.articles.create({
				slug: newSlug(input.title),
				title: input.title,
				description: input.description,
				body: input.body,
				tagList: input.tagList ?? [],
				authorId: viewer.id,
			});

			const article = await viewOf(conduit, row.slug, viewer.id);
			if (!article) return c.notFound();

			return c.json({ article }, 201);
		},
	)

	.put(
		"/articles/:slug",
		requireAuth,
		// Before the body is checked: nobody else's article gets that far.
		loadOwnArticle,
		validate("json", UpdateArticleBody),
		async (c) => {
			const { conduit, article: current } = c.var;
			const input = c.req.valid("json").article;
			const updated = await conduit.articles.update(current.slug, {
				...input,
				newSlug:
					input.title !== undefined && input.title !== current.title
						? newSlug(input.title)
						: undefined,
			});

			const article = await viewOf(conduit, updated.slug, c.var.viewer.id);
			if (!article) return c.notFound();

			return c.json({ article }, 200);
		},
	)

	.delete("/articles/:slug", requireAuth, loadOwnArticle, async (c) => {
		await c.var.conduit.articles.delete(c.var.article.slug);
		return c.body(null, 200);
	})

	// --- Favourites ---

	.post("/articles/:slug/favorite", requireAuth, loadArticle, async (c) => {
		const { conduit, viewer, article: current } = c.var;
		if (current.authorId === viewer.id) {
			return c.json(
				{ errors: { article: ["cannot favorite your own article"] } },
				422,
			);
		}

		await conduit.favorites.add(viewer.id, current.slug);
		const article = await viewOf(conduit, current.slug, viewer.id);
		if (!article) return c.notFound();

		return c.json({ article }, 200);
	})

	.delete("/articles/:slug/favorite", requireAuth, loadArticle, async (c) => {
		const { conduit, viewer, article: current } = c.var;
		await conduit.favorites.remove(viewer.id, current.slug);
		const article = await viewOf(conduit, current.slug, viewer.id);
		if (!article) return c.notFound();

		return c.json({ article }, 200);
	});

// An article as the API shows it to the one who asks, or `null`. After a
// change it is asked for again: the store has it with its author and its
// favourites, and between the change and the question somebody else may
// have deleted it.
async function viewOf(
	conduit: ConduitStore,
	slug: string,
	viewerId: string | null,
) {
	const view = await conduit.articles.view(slug, viewerId);
	return view && toArticle(view);
}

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
