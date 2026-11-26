import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Article, Comment, User } from "../src/types.ts";
import {
	registerJaneFoo,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";

describe("Delete Comment API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	let john: User;
	let jane: User;
	let article: Article;
	let comment: Comment;

	beforeEach(async () => {
		await app.conduit.reset();

		john = await registerJohnDoe(app);

		const r = await app.call<{ article: Article }>({
			url: "/api/articles",
			method: "POST",
			token: john.token,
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

		jane = await registerJaneFoo(app);
		const r2 = await app.call<{ comment: Comment }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}/comments`,
			method: "POST",
			token: jane.token,
			data: { comment: { body: "Jane's comment" } },
		});

		if (!r2.ok) {
			console.error(r2.status, r2.error);
			throw new Error("Could not create comment");
		}

		comment = r2.data.comment;
	});

	it("deletes comment", async () => {
		const r = await app.call<{ comments: Comment[] }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}/comments/${
				comment.id
			}`,
			method: "DELETE",
			token: jane.token,
		});

		expect(r.status).toBe(200);

		const r2 = await app.call<{ comments: Comment[] }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}/comments`,
		});

		expect(r2.status).toBe(200);
		expect(r2.data?.comments.length).toBe(0);
	});

	it("rejects unauthenticated", async () => {
		const r = await app.call<{ comment: Comment }>({
			url: `/api/articles/${article.slug}/comments/${comment.id}`,
			method: "DELETE",
		});
		expect(r.status).toBe(401);
	});

	it("rejects other users", async () => {
		const r = await app.call<{ comment: Comment }>({
			url: `/api/articles/${article.slug}/comments/${comment.id}`,
			method: "DELETE",
			token: john.token,
		});
		expect(r.status).toBe(403);
	});

	it("rejects non-existent-slug", async () => {
		const r = await app.call<{ comment: Comment }>({
			url: `/api/articles/non-existent-1234/comments/${comment.id}`,
			method: "DELETE",
			token: john.token,
		});
		expect(r.status).toBe(404);
	});

	it("rejects non-existent comment ID", async () => {
		const r = await app.call<{ comment: Comment }>({
			url: `/api/articles/${article.slug}/comments/1234`,
			method: "DELETE",
			token: jane.token,
		});
		expect(r.status).toBe(404);
	});
});
