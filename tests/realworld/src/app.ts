import {
	bartok,
	empty,
	json,
	parseJson,
	schema,
	type BaseContext,
} from "@bartokjs/bartok";
import { requireAuth, signToken } from "./auth.ts";
import { UniqueViolation, type Conduit } from "./conduit.ts";
import { errors, realworldErrors } from "./errors.ts";
import {
	ListArticlesQuery,
	LoginBody,
	RegisterBody,
	UpdateUserBody,
} from "./schemas.ts";
import { toArticle, toUser } from "./serialize.ts";

/** What the API needs from the app that uses it. */
export interface ConduitContext extends BaseContext {
	/** The store. */
	conduit: Conduit;
	/** The secret that tokens are signed with. */
	jwtSecret: string;
}

/**
 * The API of the RealWorld app. It is an app of its own: whoever uses it
 * provides the store and the secret through the context.
 */
export const api = bartok<ConduitContext>()
	.use(realworldErrors)

	// The store throws when a name, an address or a slug is taken.
	.onError((error) => {
		if (!(error instanceof UniqueViolation)) return;
		return errors(
			422,
			Object.fromEntries(
				error.fields.map((field) => [field, ["is already taken"]]),
			),
		);
	})

	// --- Registration and login ---

	.post(
		"/api/users",
		parseJson(),
		schema({ body: RegisterBody }),
		async (ctx) => {
			const row = ctx.conduit.users.create(ctx.body.user);
			const token = await signToken(ctx.jwtSecret, row);
			return json({ user: toUser(row, token) }, { status: 201 });
		},
	)

	.post(
		"/api/users/login",
		parseJson(),
		schema({ body: LoginBody }),
		async (ctx) => {
			const { email, password } = ctx.body.user;
			const row = ctx.conduit.users.findByEmail(email);
			if (!row || row.password !== password) {
				return errors(422, { "email or password": ["is incorrect"] });
			}

			const token = await signToken(ctx.jwtSecret, row);
			return json({ user: toUser(row, token) });
		},
	)

	// --- The current user ---

	.get("/api/user", requireAuth, async (ctx) => {
		const token = await signToken(ctx.jwtSecret, ctx.user);
		return json({ user: toUser(ctx.user, token) });
	})

	.put(
		"/api/user",
		requireAuth,
		parseJson(),
		schema({ body: UpdateUserBody }),
		async (ctx) => {
			const row = ctx.conduit.users.update(ctx.user.id, ctx.body.user);
			const token = await signToken(ctx.jwtSecret, row);
			return json({ user: toUser(row, token) });
		},
	)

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
