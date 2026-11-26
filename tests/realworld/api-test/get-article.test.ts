import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Article } from "../src/types.ts";
import { registerJohnDoe, startApp, type TestApp } from "./helpers.ts";

describe("Get Article API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	let article: Article;

	beforeEach(async () => {
		await app.conduit.reset();
		const { token } = await registerJohnDoe(app);
		const r = await app.call<{ article: Article }>({
			url: "/api/articles",
			method: "POST",
			token,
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

	it("gets article", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
		});
		expect(r.status).toBe(200);
		expect(r.data?.article).toMatchObject(article);
	});

	it("rejects non-existent slug", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/invalid-slug-1234}`,
		});
		expect(r.status).toBe(404);
	});
});
