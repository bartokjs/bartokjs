import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Article } from "../src/types.ts";
import { registerJohnDoe, startApp, type TestApp } from "./helpers.ts";

describe("", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	it("gets tags in popularity order", async () => {
		await app.conduit.reset();
		const john = await registerJohnDoe(app);

		const tagList = ["aaa", "bbb", "ccc"];

		while (tagList.length) {
			await app.call<{ article: Article }>({
				url: "/api/articles",
				method: "POST",
				token: john.token,
				data: {
					article: {
						title: "My article title",
						description: "My article description",
						body: "My article body",
						tagList,
					},
				},
			});

			tagList.shift();
		}

		const r = await app.call<{ tags: string }>({ url: "/api/tags" });

		expect(r.status).toBe(200);
		expect(r.data?.tags).toStrictEqual(["ccc", "bbb", "aaa"]);
	});
});
