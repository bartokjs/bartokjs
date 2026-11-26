import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Article } from "../src/types.ts";
import {
	registerJaneFoo,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";

describe("Delete Article API", () => {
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

	it("deletes article", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "DELETE",
			token: johnsToken,
		});

		expect(r.status).toBe(200);

		const r2 = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
		});
		expect(r2.status).toBe(404);
	});

	it("rejects unauthenticated", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "DELETE",
		});
		expect(r.status).toBe(401);
	});

	it("rejects other users", async () => {
		const jane = await registerJaneFoo(app);
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "DELETE",
			token: jane.token,
		});
		expect(r.status).toBe(403);
	});

	it("rejects non-existent slug", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/invalid-slug-1234}`,
			method: "DELETE",
			token: johnsToken,
		});
		expect(r.status).toBe(404);
	});
});
