import {
	bartok,
	empty,
	json,
	schema,
	type BaseContext,
} from "@bartokjs/bartok";
import type { Conduit } from "./conduit.ts";
import { realworldErrors } from "./errors.ts";
import { ListArticlesQuery } from "./schemas.ts";
import { toArticle } from "./serialize.ts";

/** What the API needs from the app that uses it. */
export interface ConduitContext extends BaseContext {
	/** The store. */
	conduit: Conduit;
}

/**
 * The API of the RealWorld app. It is an app of its own: whoever uses it
 * provides the store through the context.
 */
export const api = bartok<ConduitContext>()
	.use(realworldErrors)

	// --- Tags ---

	.get("/api/tags", (ctx) =>
		json({ tags: ctx.conduit.tags.popularityOrdered() }),
	)

	// --- Articles ---

	.get("/api/articles", schema({ query: ListArticlesQuery }), (ctx) => {
		const { conduit, query } = ctx;

		let authorId: string | undefined;
		if (query.author !== undefined) {
			const author = conduit.users.findByUsername(query.author);
			if (!author) return json({ articles: [], articlesCount: 0 });
			authorId = author.id;
		}

		let favoritedById: string | undefined;
		if (query.favorited !== undefined) {
			const fan = conduit.users.findByUsername(query.favorited);
			if (!fan) return empty({ status: 404 });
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
			articles: result.rows.map((row) => toArticle(conduit, row, null)),
			articlesCount: result.total,
		});
	})

	.get("/api/articles/{slug}", (ctx) => {
		const row = ctx.conduit.articles.findBySlug(ctx.params.slug);
		if (!row) return empty({ status: 404 });
		return json({ article: toArticle(ctx.conduit, row, null) });
	});

const LIMIT_MAX = 20;

function clampLimit(limit: number | undefined): number {
	if (limit === undefined) return LIMIT_MAX;
	return Math.min(Math.max(0, limit), LIMIT_MAX);
}
