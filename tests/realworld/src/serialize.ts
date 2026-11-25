// Translates Conduit rows into Realworld wire shapes. The viewer-aware
// fields (`following`, `favorited`, `favoritesCount`) are computed here
// against the live storage state — keeping them out of the row schema.

import type { ArticleRow, CommentRow, Conduit, UserRow } from "./conduit.ts";
import type { Article, Comment, Profile, User } from "./types.ts";

export function toUser(row: UserRow, token: string): User {
	return {
		email: row.email,
		username: row.username,
		bio: row.bio,
		image: row.image,
		token,
	};
}

export function toProfile(
	conduit: Conduit,
	row: UserRow,
	viewer: UserRow | null,
): Profile {
	return {
		username: row.username,
		bio: row.bio,
		image: row.image,
		following: viewer ? conduit.follows.has(viewer.id, row.id) : false,
	};
}

export function toArticle(
	conduit: Conduit,
	row: ArticleRow,
	viewer: UserRow | null,
): Article {
	const author = conduit.users.findById(row.authorId)!;
	return {
		slug: row.slug,
		title: row.title,
		description: row.description,
		body: row.body,
		tagList: row.tagList,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		favorited: viewer ? conduit.favorites.has(viewer.id, row.slug) : false,
		favoritesCount: conduit.favorites.count(row.slug),
		author: toProfile(conduit, author, viewer),
	};
}

export function toComment(
	conduit: Conduit,
	row: CommentRow,
	viewer: UserRow | null,
): Comment {
	const author = conduit.users.findById(row.authorId)!;
	return {
		id: row.id,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		body: row.body,
		author: toProfile(conduit, author, viewer),
	};
}

// Minimal title → slug. The route layer may need to disambiguate
// (e.g. by appending a counter) when an existing slug collides.
export function slugify(title: string): string {
	return title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}
