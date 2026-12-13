import { t } from "elysia";

// What the API takes. All bodies are wrapped: `{ user }`, `{ article }`,
// `{ comment }`.

export const RegisterBody = t.Object({
	user: t.Object({
		username: t.String({ minLength: 1 }),
		email: t.String({ format: "email" }),
		password: t.String({ minLength: 8 }),
	}),
});

export const LoginBody = t.Object({
	user: t.Object({
		email: t.String(),
		password: t.String(),
	}),
});

export const UpdateUserBody = t.Object({
	user: t.Object({
		username: t.Optional(t.String({ minLength: 1 })),
		email: t.Optional(t.String({ format: "email" })),
		password: t.Optional(t.String({ minLength: 8 })),
		bio: t.Optional(t.String()),
		// The empty string is how a client says "no change" here.
		image: t.Optional(t.Union([t.Literal(""), t.String({ format: "uri" })])),
	}),
});

export const CreateArticleBody = t.Object({
	article: t.Object({
		title: t.String({ minLength: 1 }),
		description: t.String({ minLength: 1 }),
		body: t.String({ minLength: 1 }),
		tagList: t.Optional(t.Array(t.String())),
	}),
});

export const UpdateArticleBody = t.Object({
	article: t.Object({
		title: t.Optional(t.String({ minLength: 1 })),
		description: t.Optional(t.String()),
		body: t.Optional(t.String()),
		tagList: t.Optional(t.Array(t.String())),
	}),
});

export const AddCommentBody = t.Object({
	comment: t.Object({
		body: t.String({ minLength: 1 }),
	}),
});

// A query arrives as strings by name. Elysia's `t.Integer` takes a number
// written in digits too.
const Pagination = {
	limit: t.Optional(t.Integer({ minimum: 0 })),
	offset: t.Optional(t.Integer({ minimum: 0 })),
};

export const ListArticlesQuery = t.Object({
	tag: t.Optional(t.String()),
	author: t.Optional(t.String()),
	favorited: t.Optional(t.String()),
	...Pagination,
});

export const FeedQuery = t.Object(Pagination);

// The parameters of a route are strings. A comment's id is a number in the
// store, written in digits alone.
//
// It is not `t.Integer()`, which would make a number of it: on Bun, Elysia
// 1.4.32 answers a route whose parameters have a number, or a default, with
// a 500. Bun's router gives parameters that cannot be defined again, and
// that is what Elysia does to fill in a default.
export const CommentParams = t.Object({
	slug: t.String(),
	id: t.String({ pattern: "^\\d+$" }),
});
