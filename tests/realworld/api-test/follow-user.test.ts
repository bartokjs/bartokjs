import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Profile } from "../src/types.ts";
import {
	expectProfile,
	registerJaneFoo,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";

describe("Follow User API", () => {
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

	it("follows user", async () => {
		const r = await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe/follow",
			method: "POST",
			token: janesToken,
		});

		expect(r.status).toBe(200);
		expectProfile(r.data?.profile, { following: true });
	});

	it("follows already followed user", async () => {
		await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe/follow",
			method: "POST",
			token: janesToken,
		});

		const r = await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe/follow",
			method: "POST",
			token: janesToken,
		});

		expect(r.status).toBe(200);
		expectProfile(r.data?.profile, { following: true });

		const r2 = await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe/follow",
			method: "DELETE",
			token: janesToken,
		});

		expect(r2.status).toBe(200);
		expectProfile(r2.data?.profile);
	});

	it("rejects following oneself", async () => {
		const r = await app.call<{ profile: Profile }>({
			url: "/api/profiles/Jane%20Foo/follow",
			method: "POST",
			token: janesToken,
		});

		expect(r.status).toBe(422);
	});
});
