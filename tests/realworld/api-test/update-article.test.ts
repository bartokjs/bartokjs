import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Article } from "../src/types.ts";
import {
	DATE_REGEX,
	registerJaneFoo,
	registerJohnDoe,
	startApp,
	type TestApp,
	VALIDATES_FIRST,
} from "./helpers.ts";

describe("Update Article API", () => {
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

	it("updates title", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			token: johnsToken,
			data: { article: { title: "My updated article title" } },
		});
		expect(r.status).toBe(200);
		expect(r.data?.article).toMatchObject({
			...article,
			updatedAt: expect.stringMatching(DATE_REGEX),
			title: "My updated article title",
			slug: expect.stringMatching(/^my-updated-article-title-/),
		});
	});

	it("updates description", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			token: johnsToken,
			data: { article: { description: "My updated article description" } },
		});
		expect(r.status).toBe(200);
		expect(r.data?.article).toMatchObject({
			...article,
			updatedAt: expect.stringMatching(DATE_REGEX),
			description: "My updated article description",
		});
	});

	it("updates body", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			token: johnsToken,
			data: { article: { body: "My updated article body" } },
		});
		expect(r.status).toBe(200);
		expect(r.data?.article).toMatchObject({
			...article,
			updatedAt: expect.stringMatching(DATE_REGEX),
			body: "My updated article body",
		});
	});

	it("updates tags", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			token: johnsToken,
			data: { article: { tagList: ["aaa", "yyy", "zzz"] } },
		});
		expect(r.status).toBe(200);
		expect(r.data?.article).toMatchObject({
			...article,
			updatedAt: expect.stringMatching(DATE_REGEX),
			tagList: ["aaa", "yyy", "zzz"],
		});
	});

	it("rejects unauthenticated", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			data: { article: { body: "My updated article body" } },
		});
		expect(r.status).toBe(401);
	});

	it("rejects other users", async () => {
		const jane = await registerJaneFoo(app);
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			data: { article: { body: "My updated article body" } },
			token: jane.token,
		});
		expect(r.status).toBe(403);
	});

	it("turns a request away before it looks at its body", async () => {
		// A body that does not fit is a 422, but not for an article that is
		// not there or is somebody else's. The app on Elysia has it the
		// other way around: see `VALIDATES_FIRST`.
		const bad = { article: { title: "" } };
		const own = await app.call({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			token: johnsToken,
			data: bad,
		});
		expect(own.status).toBe(422);

		const missing = await app.call({
			url: "/api/articles/no-such-article-1234",
			method: "PUT",
			token: johnsToken,
			data: bad,
		});
		expect(missing.status).toBe(VALIDATES_FIRST ? 422 : 404);

		const jane = await registerJaneFoo(app);
		const foreign = await app.call({
			url: `/api/articles/${encodeURIComponent(article.slug)}`,
			method: "PUT",
			token: jane.token,
			data: bad,
		});
		expect(foreign.status).toBe(VALIDATES_FIRST ? 422 : 403);
	});

	it("rejects non-existent slug", async () => {
		const r = await app.call<{ article: Article }>({
			url: `/api/articles/invalid-slug-1234}`,
			method: "PUT",
			token: johnsToken,
			data: { article: { body: "My updated article body" } },
		});
		expect(r.status).toBe(404);
	});
});
