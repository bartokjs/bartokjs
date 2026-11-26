// Conduit — the storage layer for the Realworld demo.
//
// It is shaped like a database behind a thin layer of queries. It stores
// rows and gives them back, and for what an API shows it has queries that
// join: an article comes with its author, with whether the one who asks
// follows that author, and with its favourites, in one call. It rejects on
// unique-key violations. It knows nothing about HTTP, auth, validation, or
// business rules (e.g. "users can't favorite their own articles" lives in
// the route layer).
//
// `ConduitStore` is what the route layer sees. Every method is
// asynchronous, as those of a real store are, so that the in-memory
// `Conduit` below can be replaced by SQLite or Postgres one day and the
// route layer does not care.

import { randomUUID } from "node:crypto";

// --- Rows: what the store keeps ---

export interface UserRow {
	id: string;
	email: string;
	username: string;
	password: string;
	bio: string;
	image: string | null;
}

export interface ArticleRow {
	slug: string;
	title: string;
	description: string;
	body: string;
	tagList: string[];
	authorId: string;
	createdAt: string;
	updatedAt: string;
}

export interface CommentRow {
	id: number;
	slug: string;
	body: string;
	authorId: string;
	createdAt: string;
	updatedAt: string;
}

// --- Views: what a query with joins gives, for one who asks ---

/** A user as somebody else sees them. */
export interface ProfileView {
	id: string;
	username: string;
	bio: string;
	image: string | null;
	/** Whether the one who asks follows them. False when nobody asks. */
	following: boolean;
}

/** An article with its author and its favourites. */
export interface ArticleView extends ArticleRow {
	author: ProfileView;
	/** Whether the one who asks has it among their favourites. */
	favorited: boolean;
	favoritesCount: number;
}

/** A comment with its author. */
export interface CommentView extends CommentRow {
	author: ProfileView;
}

// --- What goes in ---

export interface NewUser {
	email: string;
	username: string;
	password: string;
	bio?: string;
	image?: string | null;
}

export interface UserPatch {
	email?: string;
	username?: string;
	password?: string;
	bio?: string;
	image?: string | null;
}

export interface NewArticle {
	slug: string;
	title: string;
	description: string;
	body: string;
	tagList: string[];
	authorId: string;
}

export interface ArticlePatch {
	title?: string;
	description?: string;
	body?: string;
	tagList?: string[];
	newSlug?: string;
}

export interface NewComment {
	slug: string;
	body: string;
	authorId: string;
}

export interface ListArticlesQuery {
	tag?: string;
	authorId?: string;
	favoritedById?: string;
	limit: number;
	offset: number;
}

export interface FeedQuery {
	limit: number;
	offset: number;
}

export interface ArticlePage {
	rows: ArticleView[];
	/** How many there are in all, before the limit and the offset. */
	total: number;
}

export class UniqueViolation extends Error {
	readonly fields: string[];

	constructor(fields: string[]) {
		super(`Unique constraint violated: ${fields.join(", ")}`);
		this.name = "UniqueViolation";
		this.fields = fields;
	}
}

/**
 * The store, as the route layer sees it.
 *
 * - A method that finds nothing gives `null`.
 * - `create` and `update` reject with a {@link UniqueViolation} when a
 *   name, an address or a slug is taken.
 * - A query that gives views takes `viewerId`, the user who asks, or `null`
 *   when nobody does: `following` and `favorited` are theirs.
 * - Each method is one step: nothing else happens in the store while it
 *   runs. Between two of them anything can.
 * - What a method gives is the caller's own: changing it changes nothing
 *   in the store.
 */
export interface ConduitStore {
	users: {
		create(input: NewUser): Promise<UserRow>;
		findById(id: string): Promise<UserRow | null>;
		findByEmail(email: string): Promise<UserRow | null>;
		findByUsername(username: string): Promise<UserRow | null>;
		/** Rejects when there is no such user. */
		update(id: string, patch: UserPatch): Promise<UserRow>;
		/** A user as the one who asks sees them. */
		profile(
			username: string,
			viewerId: string | null,
		): Promise<ProfileView | null>;
	};

	articles: {
		create(input: NewArticle): Promise<ArticleRow>;
		/** The row alone, for a check that needs no more. */
		findBySlug(slug: string): Promise<ArticleRow | null>;
		/** The article as the API shows it. */
		view(slug: string, viewerId: string | null): Promise<ArticleView | null>;
		/** A page of articles, the newest first. */
		list(
			query: ListArticlesQuery,
			viewerId: string | null,
		): Promise<ArticlePage>;
		/** The articles of the users that a user follows, the newest first. */
		feed(query: FeedQuery, viewerId: string): Promise<ArticlePage>;
		/** Rejects when there is no such article. */
		update(slug: string, patch: ArticlePatch): Promise<ArticleRow>;
		/** With its comments and favourites. Says whether it was there. */
		delete(slug: string): Promise<boolean>;
	};

	comments: {
		create(input: NewComment): Promise<CommentRow>;
		/** The comments of an article, the oldest first. */
		list(slug: string, viewerId: string | null): Promise<CommentView[]>;
		findById(id: number): Promise<CommentRow | null>;
		/** Says whether it was there. */
		delete(id: number): Promise<boolean>;
	};

	follows: {
		add(followerId: string, followedId: string): Promise<void>;
		remove(followerId: string, followedId: string): Promise<void>;
	};

	favorites: {
		add(userId: string, slug: string): Promise<void>;
		remove(userId: string, slug: string): Promise<void>;
	};

	tags: {
		/** Tags that more articles have come first. */
		popularityOrdered(): Promise<string[]>;
	};

	/** Empties the store. */
	reset(): Promise<void>;
}

/**
 * The store in memory. Its methods are asynchronous in name only: each
 * does its work at once and gives a promise that is already settled.
 */
export class Conduit implements ConduitStore {
	#usersById = new Map<string, UserRow>();
	#userIdByEmail = new Map<string, string>();
	#userIdByUsername = new Map<string, string>();

	#articles = new Map<string, ArticleRow>();
	#articleSlugsByAge: string[] = []; // newest first

	#comments = new Map<number, CommentRow>();
	#commentIdsBySlug = new Map<string, number[]>();
	#nextCommentId = 1;

	// followerId -> set of followedId
	#follows = new Map<string, Set<string>>();
	// userId -> set of slug
	#favoritesByUser = new Map<string, Set<string>>();
	// slug -> set of userId
	#favoritesByArticle = new Map<string, Set<string>>();

	// --- The joins ---

	#profile(user: UserRow, viewerId: string | null): ProfileView {
		return {
			id: user.id,
			username: user.username,
			bio: user.bio,
			image: user.image,
			following:
				viewerId !== null &&
				(this.#follows.get(viewerId)?.has(user.id) ?? false),
		};
	}

	#articleView(row: ArticleRow, viewerId: string | null): ArticleView {
		return {
			...row,
			tagList: [...row.tagList],
			author: this.#profile(this.#usersById.get(row.authorId)!, viewerId),
			favorited:
				viewerId !== null &&
				(this.#favoritesByUser.get(viewerId)?.has(row.slug) ?? false),
			favoritesCount: this.#favoritesByArticle.get(row.slug)?.size ?? 0,
		};
	}

	#page(
		slugs: string[],
		query: { limit: number; offset: number },
		viewerId: string | null,
	): ArticlePage {
		return {
			rows: slugs
				.slice(query.offset, query.offset + query.limit)
				.map((slug) => this.#articleView(this.#articles.get(slug)!, viewerId)),
			total: slugs.length,
		};
	}

	// --- Users ---

	users = {
		create: async (input: NewUser): Promise<UserRow> => {
			const conflicts: string[] = [];
			if (this.#userIdByEmail.has(input.email)) conflicts.push("email");
			if (this.#userIdByUsername.has(input.username))
				conflicts.push("username");
			if (conflicts.length > 0) throw new UniqueViolation(conflicts);

			const row: UserRow = {
				id: randomUUID(),
				email: input.email,
				username: input.username,
				password: input.password,
				bio: input.bio ?? "",
				image: input.image ?? null,
			};
			this.#usersById.set(row.id, row);
			this.#userIdByEmail.set(row.email, row.id);
			this.#userIdByUsername.set(row.username, row.id);
			return { ...row };
		},

		findById: async (id: string): Promise<UserRow | null> => {
			const row = this.#usersById.get(id);
			return row ? { ...row } : null;
		},

		findByEmail: async (email: string): Promise<UserRow | null> => {
			const id = this.#userIdByEmail.get(email);
			const row = id === undefined ? undefined : this.#usersById.get(id);
			return row ? { ...row } : null;
		},

		findByUsername: async (username: string): Promise<UserRow | null> => {
			const id = this.#userIdByUsername.get(username);
			const row = id === undefined ? undefined : this.#usersById.get(id);
			return row ? { ...row } : null;
		},

		update: async (id: string, patch: UserPatch): Promise<UserRow> => {
			const row = this.#usersById.get(id);
			if (!row) throw new Error(`User not found: ${id}`);

			const conflicts: string[] = [];
			if (patch.email != null && patch.email !== row.email) {
				const owner = this.#userIdByEmail.get(patch.email);
				if (owner != null && owner !== id) conflicts.push("email");
			}
			if (patch.username != null && patch.username !== row.username) {
				const owner = this.#userIdByUsername.get(patch.username);
				if (owner != null && owner !== id) conflicts.push("username");
			}
			if (conflicts.length > 0) throw new UniqueViolation(conflicts);

			if (patch.email != null && patch.email !== row.email) {
				this.#userIdByEmail.delete(row.email);
				row.email = patch.email;
				this.#userIdByEmail.set(row.email, id);
			}
			if (patch.username != null && patch.username !== row.username) {
				this.#userIdByUsername.delete(row.username);
				row.username = patch.username;
				this.#userIdByUsername.set(row.username, id);
			}
			if (patch.password != null) row.password = patch.password;
			if (patch.bio != null) row.bio = patch.bio;
			if (patch.image !== undefined) row.image = patch.image;
			return { ...row };
		},

		profile: async (
			username: string,
			viewerId: string | null,
		): Promise<ProfileView | null> => {
			const id = this.#userIdByUsername.get(username);
			const row = id === undefined ? undefined : this.#usersById.get(id);
			return row ? this.#profile(row, viewerId) : null;
		},
	};

	// --- Articles ---

	articles = {
		create: async (input: NewArticle): Promise<ArticleRow> => {
			if (this.#articles.has(input.slug)) throw new UniqueViolation(["slug"]);
			const now = new Date().toISOString();
			const row: ArticleRow = {
				slug: input.slug,
				title: input.title,
				description: input.description,
				body: input.body,
				tagList: [...input.tagList],
				authorId: input.authorId,
				createdAt: now,
				updatedAt: now,
			};
			this.#articles.set(row.slug, row);
			this.#articleSlugsByAge.unshift(row.slug);
			return { ...row, tagList: [...row.tagList] };
		},

		findBySlug: async (slug: string): Promise<ArticleRow | null> => {
			const row = this.#articles.get(slug);
			return row ? { ...row, tagList: [...row.tagList] } : null;
		},

		view: async (
			slug: string,
			viewerId: string | null,
		): Promise<ArticleView | null> => {
			const row = this.#articles.get(slug);
			return row ? this.#articleView(row, viewerId) : null;
		},

		list: async (
			q: ListArticlesQuery,
			viewerId: string | null,
		): Promise<ArticlePage> => {
			let slugs = this.#articleSlugsByAge;
			if (q.tag !== undefined) {
				const tag = q.tag;
				slugs = slugs.filter((s) =>
					this.#articles.get(s)!.tagList.includes(tag),
				);
			}
			if (q.authorId !== undefined) {
				const authorId = q.authorId;
				slugs = slugs.filter(
					(s) => this.#articles.get(s)!.authorId === authorId,
				);
			}
			if (q.favoritedById !== undefined) {
				const favSet = this.#favoritesByUser.get(q.favoritedById);
				if (!favSet) return { rows: [], total: 0 };
				slugs = slugs.filter((s) => favSet.has(s));
			}

			return this.#page(slugs, q, viewerId);
		},

		feed: async (q: FeedQuery, viewerId: string): Promise<ArticlePage> => {
			const following = this.#follows.get(viewerId);
			if (!following || following.size === 0) {
				return { rows: [], total: 0 };
			}
			const slugs = this.#articleSlugsByAge.filter((s) =>
				following.has(this.#articles.get(s)!.authorId),
			);

			return this.#page(slugs, q, viewerId);
		},

		update: async (slug: string, patch: ArticlePatch): Promise<ArticleRow> => {
			const row = this.#articles.get(slug);
			if (!row) throw new Error(`Article not found: ${slug}`);

			if (patch.newSlug != null && patch.newSlug !== slug) {
				if (this.#articles.has(patch.newSlug))
					throw new UniqueViolation(["slug"]);
				this.#articles.delete(slug);
				row.slug = patch.newSlug;
				this.#articles.set(row.slug, row);
				const i = this.#articleSlugsByAge.indexOf(slug);
				if (i !== -1) this.#articleSlugsByAge[i] = row.slug;

				const cmtIds = this.#commentIdsBySlug.get(slug);
				if (cmtIds) {
					this.#commentIdsBySlug.delete(slug);
					this.#commentIdsBySlug.set(row.slug, cmtIds);
					for (const id of cmtIds) {
						const c = this.#comments.get(id);
						if (c) c.slug = row.slug;
					}
				}
				const favSet = this.#favoritesByArticle.get(slug);
				if (favSet) {
					this.#favoritesByArticle.delete(slug);
					this.#favoritesByArticle.set(row.slug, favSet);
					for (const userId of favSet) {
						this.#favoritesByUser.get(userId)?.delete(slug);
						let bag = this.#favoritesByUser.get(userId);
						if (!bag) {
							bag = new Set();
							this.#favoritesByUser.set(userId, bag);
						}
						bag.add(row.slug);
					}
				}
			}

			if (patch.title != null) row.title = patch.title;
			if (patch.description != null) row.description = patch.description;
			if (patch.body != null) row.body = patch.body;
			if (patch.tagList != null) row.tagList = [...patch.tagList];
			row.updatedAt = new Date().toISOString();
			return { ...row, tagList: [...row.tagList] };
		},

		delete: async (slug: string): Promise<boolean> => {
			if (!this.#articles.has(slug)) return false;
			this.#articles.delete(slug);
			this.#articleSlugsByAge = this.#articleSlugsByAge.filter(
				(s) => s !== slug,
			);
			const cmtIds = this.#commentIdsBySlug.get(slug);
			if (cmtIds) {
				for (const id of cmtIds) this.#comments.delete(id);
				this.#commentIdsBySlug.delete(slug);
			}
			const favSet = this.#favoritesByArticle.get(slug);
			if (favSet) {
				for (const userId of favSet) {
					this.#favoritesByUser.get(userId)?.delete(slug);
				}
				this.#favoritesByArticle.delete(slug);
			}
			return true;
		},
	};

	// --- Comments ---

	comments = {
		create: async (input: NewComment): Promise<CommentRow> => {
			const now = new Date().toISOString();
			const row: CommentRow = {
				id: this.#nextCommentId++,
				slug: input.slug,
				body: input.body,
				authorId: input.authorId,
				createdAt: now,
				updatedAt: now,
			};
			this.#comments.set(row.id, row);
			let bag = this.#commentIdsBySlug.get(input.slug);
			if (!bag) {
				bag = [];
				this.#commentIdsBySlug.set(input.slug, bag);
			}
			bag.push(row.id);
			return { ...row };
		},

		list: async (
			slug: string,
			viewerId: string | null,
		): Promise<CommentView[]> => {
			const ids = this.#commentIdsBySlug.get(slug);
			if (!ids) return [];
			return ids.map((id) => {
				const row = this.#comments.get(id)!;
				return {
					...row,
					author: this.#profile(this.#usersById.get(row.authorId)!, viewerId),
				};
			});
		},

		findById: async (id: number): Promise<CommentRow | null> => {
			const row = this.#comments.get(id);
			return row ? { ...row } : null;
		},

		delete: async (id: number): Promise<boolean> => {
			const row = this.#comments.get(id);
			if (!row) return false;
			this.#comments.delete(id);
			const bag = this.#commentIdsBySlug.get(row.slug);
			if (bag) {
				const i = bag.indexOf(id);
				if (i !== -1) bag.splice(i, 1);
			}
			return true;
		},
	};

	// --- Follows ---

	follows = {
		add: async (followerId: string, followedId: string): Promise<void> => {
			let bag = this.#follows.get(followerId);
			if (!bag) {
				bag = new Set();
				this.#follows.set(followerId, bag);
			}
			bag.add(followedId);
		},

		remove: async (followerId: string, followedId: string): Promise<void> => {
			this.#follows.get(followerId)?.delete(followedId);
		},
	};

	// --- Favorites ---

	favorites = {
		add: async (userId: string, slug: string): Promise<void> => {
			let userBag = this.#favoritesByUser.get(userId);
			if (!userBag) {
				userBag = new Set();
				this.#favoritesByUser.set(userId, userBag);
			}
			userBag.add(slug);
			let articleBag = this.#favoritesByArticle.get(slug);
			if (!articleBag) {
				articleBag = new Set();
				this.#favoritesByArticle.set(slug, articleBag);
			}
			articleBag.add(userId);
		},

		remove: async (userId: string, slug: string): Promise<void> => {
			this.#favoritesByUser.get(userId)?.delete(slug);
			this.#favoritesByArticle.get(slug)?.delete(userId);
		},
	};

	// --- Tags ---

	tags = {
		// Popularity-sorted: tags appearing in more articles come first.
		// Ties broken by insertion order of first appearance (stable sort).
		popularityOrdered: async (): Promise<string[]> => {
			const counts = new Map<string, number>();
			for (const a of this.#articles.values()) {
				for (const tag of a.tagList) {
					counts.set(tag, (counts.get(tag) ?? 0) + 1);
				}
			}
			return [...counts.entries()]
				.sort((a, b) => b[1] - a[1])
				.map(([tag]) => tag);
		},
	};

	// --- Reset ---

	async reset(): Promise<void> {
		this.#usersById.clear();
		this.#userIdByEmail.clear();
		this.#userIdByUsername.clear();
		this.#articles.clear();
		this.#articleSlugsByAge = [];
		this.#comments.clear();
		this.#commentIdsBySlug.clear();
		this.#nextCommentId = 1;
		this.#follows.clear();
		this.#favoritesByUser.clear();
		this.#favoritesByArticle.clear();
	}
}
