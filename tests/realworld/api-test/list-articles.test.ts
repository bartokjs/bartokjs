import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ArticleList } from "../src/types.ts";
import { startApp, type TestApp } from "./helpers.ts";

describe("List Articles API", () => {
	let app: TestApp;

	beforeAll(async () => {
		app = await startApp();
		// Written to the store for now. It goes through the API once
		// registration and article creation are there.
		const john = app.conduit.users.create({
			email: "john.doe@example.com",
			username: "john",
			password: "topsecret",
		});
		const jane = app.conduit.users.create({
			email: "jane.foo@example.com",
			username: "jane",
			password: "topsecret",
		});
		for (let i = 1; i <= 25; i++) {
			app.conduit.articles.create({
				slug: `article-${i}`,
				title: `Article ${i}`,
				description: "A description",
				body: "A body",
				tagList: i % 5 === 0 ? ["fives"] : [],
				authorId: i % 2 ? john.id : jane.id,
			});
		}
	});

	afterAll(() => app.close());

	const list = (query = "") =>
		app.call<ArticleList>({ url: `/api/articles${query}` });

	it("lists the newest 20 articles by default", async () => {
		const r = await list();
		expect(r.status).toBe(200);
		expect(r.data?.articlesCount).toBe(25);
		expect(r.data?.articles.map((a) => a.slug)).toEqual(
			Array.from({ length: 20 }, (_, i) => `article-${25 - i}`),
		);
	});

	it("pages with limit and offset", async () => {
		const r = await list("?limit=3&offset=20");
		expect(r.data?.articles.map((a) => a.slug)).toEqual([
			"article-5",
			"article-4",
			"article-3",
		]);
		expect(r.data?.articlesCount).toBe(25);
	});

	it("filters by tag", async () => {
		const r = await list("?tag=fives");
		expect(r.data?.articles.map((a) => a.slug)).toEqual([
			"article-25",
			"article-20",
			"article-15",
			"article-10",
			"article-5",
		]);
	});

	it("filters by author", async () => {
		const r = await list("?author=jane&limit=2");
		expect(r.data?.articlesCount).toBe(12);
		expect(r.data?.articles.map((a) => a.author.username)).toEqual([
			"jane",
			"jane",
		]);
	});

	it("gives an empty list for an author that does not exist", async () => {
		const r = await list("?author=nobody");
		expect(r.data).toEqual({ articles: [], articlesCount: 0 });
	});

	it("rejects a limit that is not a number", async () => {
		const r = await list("?limit=many");
		expect(r.status).toBe(422);
		expect(Object.keys(r.error?.errors ?? {})).toEqual(["limit"]);
	});

	it("rejects a negative offset, in the envelope of the API", async () => {
		const r = await list("?offset=-1&limit=x");
		expect(r.status).toBe(422);
		expect(r.error).toEqual({
			errors: {
				limit: [expect.any(String)],
				offset: [expect.any(String)],
			},
		});
	});
});
