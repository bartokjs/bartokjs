import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Profile } from "../src/types.ts";
import {
	expectProfile,
	registerJaneFoo,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";

describe("Unfollow User API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	let janesToken: string;

	beforeEach(async () => {
		await app.conduit.reset();
		await registerJohnDoe(app);
		const jane = await registerJaneFoo(app);
		janesToken = jane.token;
	});

	it("unfollows followed profile", async () => {
		await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe/follow",
			method: "POST",
			token: janesToken,
		});

		const r = await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe/follow",
			method: "DELETE",
			token: janesToken,
		});

		expect(r.status).toBe(200);
		expectProfile(r.data?.profile);
	});

	it("unfollows already unfollowed profile", async () => {
		const r = await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe/follow",
			method: "DELETE",
			token: janesToken,
		});

		expect(r.status).toBe(200);
		expectProfile(r.data?.profile);
	});
});
