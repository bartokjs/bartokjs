import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Article } from "../src/types.ts";
import { DATE_REGEX, startApp, type TestApp } from "./helpers.ts";

describe("Get Article API", () => {
	let app: TestApp;

	beforeAll(async () => {
		app = await startApp();
		// Written to the store for now. It goes through the API once
		// registration and article creation are there.
		const john = app.conduit.users.create({
			email: "john.doe@example.com",
			username: "John Doe",
			password: "topsecret",
		});
		app.conduit.articles.create({
			slug: "my-article-title",
			title: "My article title",
			description: "My article description",
			body: "My article body",
			tagList: ["aaa", "bbb", "ccc"],
			authorId: john.id,
		});
	});

	afterAll(() => app.close());

	it("gets article", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent("my-article-title")}`,
		});
		expect(r.status).toBe(200);
		expect(r.data?.article).toMatchObject({
			slug: "my-article-title",
			title: "My article title",
			description: "My article description",
			body: "My article body",
			tagList: ["aaa", "bbb", "ccc"],
			createdAt: expect.stringMatching(DATE_REGEX) as unknown,
			updatedAt: expect.stringMatching(DATE_REGEX) as unknown,
			favorited: false,
			favoritesCount: 0,
			author: {
				username: "John Doe",
				bio: "",
				image: null,
				following: false,
			},
		});
	});

	it("rejects non-existent slug", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/invalid-slug-1234}`,
		});
		expect(r.status).toBe(404);
	});

	it("answers 404 for a path that the API does not have", async () => {
		const r = await app.call({ url: "/api/nope" });
		expect(r.status).toBe(404);
	});

	it("answers 405 for a method that a path does not have", async () => {
		const r = await app.call({ url: "/api/tags", method: "DELETE" });
		expect(r.status).toBe(405);
	});
});
