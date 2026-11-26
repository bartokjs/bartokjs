import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ArticleList, User } from "../src/types.ts";
import { startApp, type TestApp } from "./helpers.ts";
import { populate, RANDOM_NAMES } from "./populate.ts";

describe("Feed Articles API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	let me: User;

	beforeAll(async () => {
		await app.conduit.reset();
		await populate(app);
		const r = await app.call<{ user: User }>({
			url: "/api/users/login",
			method: "POST",
			data: {
				user: {
					email: "donnetta.peterkin@example.com",
					password: "Donnetta Peterkin's password",
				},
			},
		});

		if (!r.ok) throw new Error("Could not login");

		me = r.data.user;

		// Follow the first 21
		for (const username of RANDOM_NAMES.slice(0, 21)) {
			await app.call({
				url: `/api/profiles/${encodeURIComponent(username)}/follow`,
				method: "POST",
				token: me.token,
			});
		}
	});

	it("lists last 20 articles", async () => {
		const r = await app.call<ArticleList>({
			url: "/api/articles/feed",
			token: me.token,
		});

		expect(r.status).toBe(200);

		expect(r.data?.articlesCount).toBe(21);

		expect(r.data?.articles.length).toBe(20);

		r.data?.articles.forEach((article, i) => {
			expect(article).toMatchObject({
				title: expect.stringContaining(String(20 - i)),
				author: { following: true },
			});
		});
	});

	it("honors limit parameter", async () => {
		const r = await app.call<ArticleList>({
			url: "/api/articles/feed?limit=10",
			token: me.token,
		});

		expect(r.status).toBe(200);

		expect(r.data?.articlesCount).toBe(21);

		expect(r.data?.articles.length).toBe(10);

		r.data?.articles.forEach((article, i) => {
			expect(article).toMatchObject({
				title: expect.stringContaining(String(20 - i)),
				author: { following: true },
			});
		});
	});

	it("doesn't allow limit to be greater than 20", async () => {
		const r = await app.call<ArticleList>({
			url: "/api/articles/feed?limit=50",
			token: me.token,
		});

		expect(r.status).toBe(200);

		expect(r.data?.articlesCount).toBe(21);

		expect(r.data?.articles.length).toBe(20);

		r.data?.articles.forEach((article, i) => {
			expect(article).toMatchObject({
				title: expect.stringContaining(String(20 - i)),
				author: { following: true },
			});
		});
	});

	it("honors offset parameter", async () => {
		const r = await app.call<ArticleList>({
			url: "/api/articles/feed?offset=10",
			token: me.token,
		});

		expect(r.status).toBe(200);

		expect(r.data?.articlesCount).toBe(21);

		expect(r.data?.articles.length).toBe(11);

		r.data?.articles.forEach((article, i) => {
			expect(article).toMatchObject({
				title: expect.stringContaining(String(10 - i)),
				author: { following: true },
			});
		});
	});
});
