import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "./helpers.ts";

describe("Get Tags API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	it("gets tags in popularity order", async () => {
		// Written to the store for now. It goes through the API once
		// registration and article creation are there.
		const john = app.conduit.users.create({
			email: "john.doe@example.com",
			username: "John Doe",
			password: "topsecret",
		});
		const tagList = ["aaa", "bbb", "ccc"];
		while (tagList.length) {
			app.conduit.articles.create({
				slug: `my-article-${tagList.length}`,
				title: "My article title",
				description: "My article description",
				body: "My article body",
				tagList,
				authorId: john.id,
			});
			tagList.shift();
		}

		const r = await app.call<{ tags: string[] }>({ url: "/api/tags" });

		expect(r.status).toBe(200);
		expect(r.data?.tags).toStrictEqual(["ccc", "bbb", "aaa"]);
	});
});
