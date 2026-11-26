import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Article, Comment } from "../src/types.ts";
import {
	DATE_REGEX,
	expectProfile,
	registerJaneFoo,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";

describe("Add Comments to an Article API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	let article: Article;
	let johnsToken: string;

	beforeEach(async () => {
		await app.conduit.reset();

		const john = await registerJohnDoe(app);
		johnsToken = john.token;

		const r = await app.call<{ article: Article }>({
			url: "/api/articles",
			method: "POST",
			token: johnsToken,
			data: {
				article: {
					title: "My article title",
					description: "My article description",
					body: "My article body",
					tagList: ["aaa", "bbb", "ccc"],
				},
			},
		});

		if (!r.ok) {
			console.error(r.status, r.error);
			throw new Error("Could not create article");
		}

		article = r.data.article;
	});

	it("adds comment", async () => {
		const jane = await registerJaneFoo(app);
		const r = await app.call<{ comment: Comment }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}/comments`,
			method: "POST",
			token: jane.token,
			data: { comment: { body: "Jane's comment" } },
		});

		expect(r.status).toBe(200);
		expect(r.data?.comment).toMatchObject({
			createdAt: expect.stringMatching(DATE_REGEX),
			updatedAt: expect.stringMatching(DATE_REGEX),
			body: "Jane's comment",
		});
		expect(typeof r.data?.comment.id).toBe("number");
		expectProfile(r.data?.comment.author, { username: "Jane Foo" });
	});

	it("rejects non-existent slug", async () => {
		const jane = await registerJaneFoo(app);
		const r = await app.call<{ comment: Comment }>({
			url: `/api/articles/non-existent-1234/comments`,
			method: "POST",
			token: jane.token,
			data: { comment: { body: "Jane's comment" } },
		});
		expect(r.status).toBe(404);
	});

	it("rejects unauthenticated", async () => {
		const r = await app.call<{ comment: Comment }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}/comments`,
			method: "POST",
			data: { comment: { body: "Jane's comment" } },
		});
		expect(r.status).toBe(401);
	});
});
