import { Type } from "typebox";

// What the API answers with. Fastify writes the JSON from these, so a field
// that is not in them is not sent.

const Image = Type.Union([Type.String(), Type.Null()]);

const User = Type.Object({
	email: Type.String(),
	username: Type.String(),
	bio: Type.String(),
	image: Image,
	token: Type.String(),
});

const Profile = Type.Object({
	username: Type.String(),
	bio: Type.String(),
	image: Image,
	following: Type.Boolean(),
});

const Article = Type.Object({
	slug: Type.String(),
	title: Type.String(),
	description: Type.String(),
	body: Type.String(),
	tagList: Type.Array(Type.String()),
	createdAt: Type.String(),
	updatedAt: Type.String(),
	favorited: Type.Boolean(),
	favoritesCount: Type.Integer(),
	author: Profile,
});

const Comment = Type.Object({
	id: Type.Integer(),
	createdAt: Type.String(),
	updatedAt: Type.String(),
	body: Type.String(),
	author: Profile,
});

export const UserResponse = Type.Object({ user: User });
export const ProfileResponse = Type.Object({ profile: Profile });
export const ArticleResponse = Type.Object({ article: Article });
export const ArticlesResponse = Type.Object({
	articles: Type.Array(Article),
	articlesCount: Type.Integer(),
});
export const CommentResponse = Type.Object({ comment: Comment });
export const CommentsResponse = Type.Object({ comments: Type.Array(Comment) });
export const TagsResponse = Type.Object({ tags: Type.Array(Type.String()) });

/** The error envelope of the RealWorld API. */
export const Errors = Type.Object({
	errors: Type.Record(Type.String(), Type.Array(Type.String())),
});

// What the API takes. All bodies are wrapped: `{ user }`, `{ article }`,
// `{ comment }`.

export const RegisterBody = Type.Object({
	user: Type.Object({
		username: Type.String({ minLength: 1 }),
		email: Type.String({ format: "email" }),
		password: Type.String({ minLength: 8 }),
	}),
});

export const LoginBody = Type.Object({
	user: Type.Object({
		email: Type.String(),
		password: Type.String(),
	}),
});

export const UpdateUserBody = Type.Object({
	user: Type.Object({
		username: Type.Optional(Type.String({ minLength: 1 })),
		email: Type.Optional(Type.String({ format: "email" })),
		password: Type.Optional(Type.String({ minLength: 8 })),
		bio: Type.Optional(Type.String()),
		// The empty string is how a client says "no change" here.
		image: Type.Optional(
			Type.Union([Type.Literal(""), Type.String({ format: "uri" })]),
		),
	}),
});

export const CreateArticleBody = Type.Object({
	article: Type.Object({
		title: Type.String({ minLength: 1 }),
		description: Type.String({ minLength: 1 }),
		body: Type.String({ minLength: 1 }),
		tagList: Type.Optional(Type.Array(Type.String())),
	}),
});

export const UpdateArticleBody = Type.Object({
	article: Type.Object({
		title: Type.Optional(Type.String({ minLength: 1 })),
		description: Type.Optional(Type.String()),
		body: Type.Optional(Type.String()),
		tagList: Type.Optional(Type.Array(Type.String())),
	}),
});

export const AddCommentBody = Type.Object({
	comment: Type.Object({
		body: Type.String({ minLength: 1 }),
	}),
});

const Pagination = {
	limit: Type.Optional(Type.Integer({ minimum: 0 })),
	offset: Type.Optional(Type.Integer({ minimum: 0 })),
};

export const ListArticlesQuery = Type.Object({
	tag: Type.Optional(Type.String()),
	author: Type.Optional(Type.String()),
	favorited: Type.Optional(Type.String()),
	...Pagination,
});

export const FeedQuery = Type.Object(Pagination);

export const SlugParams = Type.Object({ slug: Type.String() });
export const UsernameParams = Type.Object({ username: Type.String() });
export const CommentParams = Type.Object({
	slug: Type.String(),
	id: Type.Integer(),
});
