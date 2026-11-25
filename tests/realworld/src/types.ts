// Public API types — the wire shapes documented in the Realworld spec.
// These appear in JSON requests/responses and are shared by the routes,
// the test client, and (eventually) frontend integrations.

export interface User {
	email: string;
	username: string;
	bio: string;
	image: string | null;
	token: string;
}

export interface Profile {
	username: string;
	bio: string;
	image: string | null;
	following: boolean;
}

export interface Article {
	slug: string;
	title: string;
	description: string;
	body: string;
	tagList: string[];
	createdAt: string;
	updatedAt: string;
	favorited: boolean;
	favoritesCount: number;
	author: Profile;
}

export interface Comment {
	id: number;
	createdAt: string;
	updatedAt: string;
	body: string;
	author: Profile;
}

export interface ArticleList {
	articles: Article[];
	articlesCount: number;
}

export interface CommentList {
	comments: Comment[];
}

export interface TagList {
	tags: string[];
}

// Realworld error envelope: { errors: { field: ["msg", ...], ... } }.
// The "field" key is intentionally loose — different endpoints surface
// different fields ("email or password", "body", etc.).
export interface ApiErrors {
	errors: Record<string, string[]>;
}
