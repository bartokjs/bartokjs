import { randomUUID } from "node:crypto";
import { bartok, empty, json, parseJson, schema } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { errors, forbidden, notFound } from "./errors.ts";
import {
	CreateArticleBody,
	FeedQuery,
	ListArticlesQuery,
	UpdateArticleBody,
} from "./schemas.ts";
import { slugify, toArticle } from "./serialize.ts";

/** Articles: listing, the feed, one article, writing, and favourites. */
export const articles = bartok<ConduitContext>()
	.get(
		"/api/articles",
		optionalAuth,
		schema({ query: ListArticlesQuery }),
		(ctx) => {
			const { conduit, query, user } = ctx;

			let authorId: string | undefined;
			if (query.author !== undefined) {
				const author = conduit.users.findByUsername(query.author);
				if (!author) return json({ articles: [], articlesCount: 0 });
				authorId = author.id;
			}

			let favoritedById: string | undefined;
			if (query.favorited !== undefined) {
				const fan = conduit.users.findByUsername(query.favorited);
				if (!fan) return notFound();
				favoritedById = fan.id;
			}

			const result = conduit.articles.list({
				tag: query.tag,
				authorId,
				favoritedById,
				limit: clampLimit(query.limit),
				offset: query.offset ?? 0,
			});

			return json({
				articles: result.rows.map((row) => toArticle(conduit, row, user)),
				articlesCount: result.total,
			});
		},
	)

	.get(
		"/api/articles/feed",
		requireAuth,
		schema({ query: FeedQuery }),
		(ctx) => {
			const { conduit, query, user } = ctx;
			const result = conduit.articles.feed({
				followerId: user.id,
				limit: clampLimit(query.limit),
				offset: query.offset ?? 0,
			});

			return json({
				articles: result.rows.map((row) => toArticle(conduit, row, user)),
				articlesCount: result.total,
			});
		},
	)

	.get("/api/articles/{slug}", optionalAuth, (ctx) => {
		const row = ctx.conduit.articles.findBySlug(ctx.params.slug);
		if (!row) return notFound();
		return json({ article: toArticle(ctx.conduit, row, ctx.user) });
	})

	.post(
		"/api/articles",
		requireAuth,
		parseJson(),
		schema({ body: CreateArticleBody }),
		(ctx) => {
			const input = ctx.body.article;
			const row = ctx.conduit.articles.create({
				slug: newSlug(input.title),
				title: input.title,
				description: input.description,
				body: input.body,
				tagList: input.tagList ?? [],
				authorId: ctx.user.id,
			});

			return json(
				{ article: toArticle(ctx.conduit, row, ctx.user) },
				{ status: 201 },
			);
		},
	)

	.put(
		"/api/articles/{slug}",
		requireAuth,
		parseJson(),
		schema({ body: UpdateArticleBody }),
		(ctx) => {
			const row = ctx.conduit.articles.findBySlug(ctx.params.slug);
			if (!row) return notFound();
			if (row.authorId !== ctx.user.id) return forbidden();

			const input = ctx.body.article;
			const updated = ctx.conduit.articles.update(ctx.params.slug, {
				...input,
				newSlug:
					input.title !== undefined && input.title !== row.title
						? newSlug(input.title)
						: undefined,
			});

			return json({ article: toArticle(ctx.conduit, updated, ctx.user) });
		},
	)

	.delete("/api/articles/{slug}", requireAuth, (ctx) => {
		const row = ctx.conduit.articles.findBySlug(ctx.params.slug);
		if (!row) return notFound();
		if (row.authorId !== ctx.user.id) return forbidden();

		ctx.conduit.articles.delete(ctx.params.slug);
		return empty({ status: 200 });
	})

	// --- Favourites ---

	.post("/api/articles/{slug}/favorite", requireAuth, (ctx) => {
		const row = ctx.conduit.articles.findBySlug(ctx.params.slug);
		if (!row) return notFound();
		if (row.authorId === ctx.user.id) {
			return errors(422, { article: ["cannot favorite your own article"] });
		}

		ctx.conduit.favorites.add(ctx.user.id, ctx.params.slug);
		return json({ article: toArticle(ctx.conduit, row, ctx.user) });
	})

	.delete("/api/articles/{slug}/favorite", requireAuth, (ctx) => {
		const row = ctx.conduit.articles.findBySlug(ctx.params.slug);
		if (!row) return notFound();

		ctx.conduit.favorites.remove(ctx.user.id, ctx.params.slug);
		return json({ article: toArticle(ctx.conduit, row, ctx.user) });
	});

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
