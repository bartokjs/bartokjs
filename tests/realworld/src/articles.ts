import { randomUUID } from "node:crypto";
import { bartok, empty, json, parseJson, schema } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitStore } from "./conduit.ts";
import type { ConduitContext } from "./context.ts";
import { errors, notFound } from "./errors.ts";
import { loadArticle, loadOwnArticle } from "./load.ts";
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
		"/articles",
		optionalAuth,
		schema({ query: ListArticlesQuery }),
		async (ctx) => {
			const { conduit, query, user } = ctx;

			let authorId: string | undefined;
			if (query.author !== undefined) {
				const author = await conduit.users.findByUsername(query.author);
				if (!author) return json({ articles: [], articlesCount: 0 });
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
				user?.id ?? null,
			);

			return json({
				articles: page.rows.map(toArticle),
				articlesCount: page.total,
			});
		},
	)

	.get(
		"/articles/feed",
		requireAuth,
		schema({ query: FeedQuery }),
		async (ctx) => {
			const page = await ctx.conduit.articles.feed(
				{ limit: clampLimit(ctx.query.limit), offset: ctx.query.offset ?? 0 },
				ctx.user.id,
			);

			return json({
				articles: page.rows.map(toArticle),
				articlesCount: page.total,
			});
		},
	)

	.get("/articles/{slug}", optionalAuth, async (ctx) => {
		const article = await viewOf(
			ctx.conduit,
			ctx.params.slug,
			ctx.user?.id ?? null,
		);

		return article ? json({ article }) : notFound();
	})

	.post("/articles", requireAuth, parseJson(CreateArticleBody), async (ctx) => {
		const input = ctx.body.article;
		const row = await ctx.conduit.articles.create({
			slug: newSlug(input.title),
			title: input.title,
			description: input.description,
			body: input.body,
			tagList: input.tagList ?? [],
			authorId: ctx.user.id,
		});

		const article = await viewOf(ctx.conduit, row.slug, ctx.user.id);
		return article ? json({ article }, { status: 201 }) : notFound();
	})

	.put(
		"/articles/{slug}",
		requireAuth,
		// Before the body is read: nobody else's article gets that far.
		loadOwnArticle,
		parseJson(UpdateArticleBody),
		async (ctx) => {
			const input = ctx.body.article;
			const updated = await ctx.conduit.articles.update(ctx.article.slug, {
				...input,
				newSlug:
					input.title !== undefined && input.title !== ctx.article.title
						? newSlug(input.title)
						: undefined,
			});

			const article = await viewOf(ctx.conduit, updated.slug, ctx.user.id);
			return article ? json({ article }) : notFound();
		},
	)

	.delete("/articles/{slug}", requireAuth, loadOwnArticle, async (ctx) => {
		await ctx.conduit.articles.delete(ctx.article.slug);
		return empty({ status: 200 });
	})

	// --- Favourites ---

	.post("/articles/{slug}/favorite", requireAuth, loadArticle, async (ctx) => {
		if (ctx.article.authorId === ctx.user.id) {
			return errors(422, { article: ["cannot favorite your own article"] });
		}

		await ctx.conduit.favorites.add(ctx.user.id, ctx.article.slug);
		const article = await viewOf(ctx.conduit, ctx.article.slug, ctx.user.id);
		return article ? json({ article }) : notFound();
	})

	.delete(
		"/articles/{slug}/favorite",
		requireAuth,
		loadArticle,
		async (ctx) => {
			await ctx.conduit.favorites.remove(ctx.user.id, ctx.article.slug);
			const article = await viewOf(ctx.conduit, ctx.article.slug, ctx.user.id);
			return article ? json({ article }) : notFound();
		},
	);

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
