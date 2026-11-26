// Translates what the store gives into Realworld wire shapes. The store's
// views have the viewer-aware fields (`following`, `favorited`,
// `favoritesCount`) in them already, so nothing here asks the store.

import type {
	ArticleView,
	CommentView,
	ProfileView,
	UserRow,
} from "./conduit.ts";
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

/**
 * A profile, from a view of the store, or from a user's row together with
 * what a route knows about `following` (it has just followed them, say).
 */
export function toProfile(
	view: Pick<ProfileView, "username" | "bio" | "image" | "following">,
): Profile {
	return {
		username: view.username,
		bio: view.bio,
		image: view.image,
		following: view.following,
	};
}

export function toArticle(view: ArticleView): Article {
	return {
		slug: view.slug,
		title: view.title,
		description: view.description,
		body: view.body,
		tagList: view.tagList,
		createdAt: view.createdAt,
		updatedAt: view.updatedAt,
		favorited: view.favorited,
		favoritesCount: view.favoritesCount,
		author: toProfile(view.author),
	};
}

export function toComment(
	view: Pick<CommentView, "id" | "createdAt" | "updatedAt" | "body"> & {
		author: Parameters<typeof toProfile>[0];
	},
): Comment {
	return {
		id: view.id,
		createdAt: view.createdAt,
		updatedAt: view.updatedAt,
		body: view.body,
		author: toProfile(view.author),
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
