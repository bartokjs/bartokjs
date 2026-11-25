import { z } from "zod";

// Realworld endpoints all wrap their request body in a top-level
// `{ user }` / `{ article }` / `{ comment }` envelope. Schemas mirror
// the wire shape exactly. Error messages are explicit (no zod defaults)
// so the realworld error mapper produces stable wire output.

const Required = "Required";

const Email = z.email("is invalid");
const ImageUrl = z.url("is invalid");

// Realworld treats an empty string image as "not present" — the update
// endpoints accept an empty string in the same payload they use for
// other field updates. Coerce empty → undefined before the URL check.
const OptionalImage = z.preprocess(
	(v) => (v === "" ? undefined : v),
	ImageUrl.optional(),
);

export const RegisterBody = z.object({
	user: z.object({
		username: z.string({ error: () => Required }).min(1, "can't be blank"),
		email: z.string({ error: () => Required }).pipe(Email),
		password: z
			.string({ error: () => Required })
			.min(8, "is too short (minimum is 8 characters)"),
	}),
});

export const LoginBody = z.object({
	user: z.object({
		email: z.string({ error: () => Required }),
		password: z.string({ error: () => Required }),
	}),
});

export const UpdateUserBody = z.object({
	user: z.object({
		username: z.string().min(1, "can't be blank").optional(),
		email: Email.optional(),
		password: z
			.string()
			.min(8, "is too short (minimum is 8 characters)")
			.optional(),
		bio: z.string().optional(),
		image: OptionalImage,
	}),
});

export const CreateArticleBody = z.object({
	article: z.object({
		title: z.string({ error: () => Required }).min(1, "can't be blank"),
		description: z.string({ error: () => Required }).min(1, "can't be blank"),
		body: z.string({ error: () => Required }).min(1, "can't be blank"),
		tagList: z.array(z.string()).optional(),
	}),
});

export const UpdateArticleBody = z.object({
	article: z.object({
		title: z.string().min(1, "can't be blank").optional(),
		description: z.string().optional(),
		body: z.string().optional(),
		tagList: z.array(z.string()).optional(),
	}),
});

export const AddCommentBody = z.object({
	comment: z.object({
		body: z.string({ error: () => Required }).min(1, "can't be blank"),
	}),
});

// Query parsers. The schema slot delivers the raw `?...` string;
// preprocess into a flat string map so the inner object validates.
function parseQuery(v: unknown): unknown {
	if (typeof v !== "string") return v;
	return Object.fromEntries(new URLSearchParams(v));
}

const PaginationFields = {
	limit: z.coerce.number().int().nonnegative().optional(),
	offset: z.coerce.number().int().nonnegative().optional(),
};

export const ListArticlesQuery = z.preprocess(
	parseQuery,
	z.object({
		tag: z.string().optional(),
		author: z.string().optional(),
		favorited: z.string().optional(),
		...PaginationFields,
	}),
);

export const FeedQuery = z.preprocess(parseQuery, z.object(PaginationFields));

export const SlugParams = z.object({ slug: z.string() });
export const UsernameParams = z.object({ username: z.string() });
export const SlugAndCommentIdParams = z.object({
	slug: z.string(),
	id: z.coerce.number().int(),
});
