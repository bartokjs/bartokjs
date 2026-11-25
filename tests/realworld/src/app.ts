import {
	bartok,
	BartokResponse,
	json,
	type BaseContext,
} from "@bartokjs/bartok";
import type { Conduit } from "./conduit.ts";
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
	// --- Tags ---

	.get("/api/tags", (ctx) =>
		json({ tags: ctx.conduit.tags.popularityOrdered() }),
	)

	// --- Articles ---

	.get("/api/articles/{slug}", (ctx) => {
		const row = ctx.conduit.articles.findBySlug(ctx.params.slug);
		if (!row) return notFound();
		return json({ article: toArticle(ctx.conduit, row, null) });
	});

function notFound() {
	return new BartokResponse(null, { status: 404 });
}
