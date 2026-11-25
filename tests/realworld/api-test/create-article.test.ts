import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Article } from "../src/types.ts";
import {
	DATE_REGEX,
	expectProfile,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";

describe("Create Article API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	beforeEach(() => app.conduit.reset());

	const article = {
		title: "My article title",
		description: "My article description",
		body: "My article body",
		tagList: ["aaa", "bbb", "ccc"],
	};

	it("creates an article", async () => {
		const { token } = await registerJohnDoe(app);
		const r = await app.call<{ article: Article }>({
			url: "/api/articles",
			method: "POST",
			token,
			data: { article },
		});

		expect(r.status).toBe(201);
		expect(r.data?.article).toMatchObject({
			slug: expect.stringMatching(/^my-article-title-/),
			title: "My article title",
			description: "My article description",
			body: "My article body",
			tagList: ["aaa", "bbb", "ccc"],
			createdAt: expect.stringMatching(DATE_REGEX),
			updatedAt: expect.stringMatching(DATE_REGEX),
			favorited: false,
			favoritesCount: 0,
		});
		expectProfile(r.data?.article.author);
	});

	it("rejects aunauthenticated", async () => {
		const r = await app.call<{ article: Article }>({
			url: "/api/articles",
			method: "POST",
			data: { article },
		});

		expect(r.status).toBe(401);
	});

	const props = ["title", "description", "body"];
	for (const prop of props) {
		it(`rejects empty ${prop}`, async () => {
			const { token } = await registerJohnDoe(app);
			const r = await app.call<{ article: Article }>({
				url: "/api/articles",
				method: "POST",
				data: { article: { ...article, [prop]: "" } },
				token,
			});

			expect(r.status).toBe(422);
			expect(r.error).toMatchObject({ errors: { [prop]: ["can't be blank"] } });
		});
	}
});
