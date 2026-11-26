import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { User } from "../src/types.ts";
import {
	expectUser,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";
describe("Get Current User API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	beforeEach(async () => {
		await app.conduit.reset();
	});

	it("gets user info", async () => {
		const { token } = await registerJohnDoe(app);

		const data = {
			email: "updated@example.com",
			username: "updated username",
			bio: "updated bio",
			image: "https://example.com/image.jpeg",
		};

		await app.call({
			url: "/api/user",
			method: "PUT",
			token,
			data: { user: data },
		});

		const r = await app.call<{ user: User }>({ url: "/api/user", token });

		expect(r.status).toBe(200);
		expectUser(r.data?.user, data);
	});

	it("rejects unauthenticated", async () => {
		const r = await app.call<{ user: User }>({ url: "/api/user" });
		expect(r.status).toBe(401);
	});
});
