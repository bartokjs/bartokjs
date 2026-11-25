// Conduit — the in-memory storage layer for the Realworld demo.
//
// Acts like a dumb ORM: stores rows, fetches rows, throws on unique-key
// violations. Knows nothing about HTTP, auth, validation, or business
// rules (e.g. "users can't favorite their own articles" lives in the
// route layer). Replace this whole file with a SQLite or Postgres
// implementation later — the route layer should not care.

import { randomUUID } from "node:crypto";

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

export class UniqueViolation extends Error {
	readonly fields: string[];

	constructor(fields: string[]) {
		super(`Unique constraint violated: ${fields.join(", ")}`);
		this.name = "UniqueViolation";
		this.fields = fields;
	}
}

export interface ListArticlesQuery {
	tag?: string;
	authorId?: string;
	favoritedById?: string;
	limit: number;
	offset: number;
}

export interface FeedQuery {
	followerId: string;
	limit: number;
	offset: number;
}

export interface ListResult {
	rows: ArticleRow[];
	total: number;
}

export class Conduit {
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

	// --- Users ---

	users = {
		create: (input: {
			email: string;
			username: string;
			password: string;
			bio?: string;
			image?: string | null;
		}): UserRow => {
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
			return row;
		},

		findById: (id: string): UserRow | null => this.#usersById.get(id) ?? null,

		findByEmail: (email: string): UserRow | null => {
			const id = this.#userIdByEmail.get(email);
			return id ? (this.#usersById.get(id) ?? null) : null;
		},

		findByUsername: (username: string): UserRow | null => {
			const id = this.#userIdByUsername.get(username);
			return id ? (this.#usersById.get(id) ?? null) : null;
		},

		update: (
			id: string,
			patch: {
				email?: string;
				username?: string;
				password?: string;
				bio?: string;
				image?: string | null;
			},
		): UserRow => {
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
			return row;
		},
	};

	// --- Articles ---

	articles = {
		create: (input: {
			slug: string;
			title: string;
			description: string;
			body: string;
			tagList: string[];
			authorId: string;
		}): ArticleRow => {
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
			return row;
		},

		findBySlug: (slug: string): ArticleRow | null =>
			this.#articles.get(slug) ?? null,

		list: (q: ListArticlesQuery): ListResult => {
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

			const total = slugs.length;
			const page = slugs
				.slice(q.offset, q.offset + q.limit)
				.map((s) => this.#articles.get(s)!);
			return { rows: page, total };
		},

		feed: (q: FeedQuery): ListResult => {
			const following = this.#follows.get(q.followerId);
			if (!following || following.size === 0) {
				return { rows: [], total: 0 };
			}
			const slugs = this.#articleSlugsByAge.filter((s) =>
				following.has(this.#articles.get(s)!.authorId),
			);
			const total = slugs.length;
			const page = slugs
				.slice(q.offset, q.offset + q.limit)
				.map((s) => this.#articles.get(s)!);
			return { rows: page, total };
		},

		update: (
			slug: string,
			patch: {
				title?: string;
				description?: string;
				body?: string;
				tagList?: string[];
				newSlug?: string;
			},
		): ArticleRow => {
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
			return row;
		},

		delete: (slug: string): boolean => {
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
		create: (input: {
			slug: string;
			body: string;
			authorId: string;
		}): CommentRow => {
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
			return row;
		},

		list: (slug: string): CommentRow[] => {
			const ids = this.#commentIdsBySlug.get(slug);
			if (!ids) return [];
			return ids.map((id) => this.#comments.get(id)!);
		},

		findById: (id: number): CommentRow | null => this.#comments.get(id) ?? null,

		delete: (id: number): boolean => {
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
		add: (followerId: string, followedId: string): void => {
			let bag = this.#follows.get(followerId);
			if (!bag) {
				bag = new Set();
				this.#follows.set(followerId, bag);
			}
			bag.add(followedId);
		},

		remove: (followerId: string, followedId: string): void => {
			this.#follows.get(followerId)?.delete(followedId);
		},

		has: (followerId: string, followedId: string): boolean =>
			this.#follows.get(followerId)?.has(followedId) ?? false,
	};

	// --- Favorites ---

	favorites = {
		add: (userId: string, slug: string): void => {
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

		remove: (userId: string, slug: string): void => {
			this.#favoritesByUser.get(userId)?.delete(slug);
			this.#favoritesByArticle.get(slug)?.delete(userId);
		},

		has: (userId: string, slug: string): boolean =>
			this.#favoritesByUser.get(userId)?.has(slug) ?? false,

		count: (slug: string): number =>
			this.#favoritesByArticle.get(slug)?.size ?? 0,
	};

	// --- Tags ---

	tags = {
		// Popularity-sorted: tags appearing in more articles come first.
		// Ties broken by insertion order of first appearance (stable sort).
		popularityOrdered: (): string[] => {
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

	reset(): void {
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
