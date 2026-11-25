import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { User } from "../src/types.ts";
import {
	expectUser,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";
describe("Authentication API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	beforeEach(async () => {
		app.conduit.reset();
		await registerJohnDoe(app);
	});

	it("authenticates user with correct credentials", async () => {
		const r = await app.call<{ user: User }>({
			url: "/api/users/login",
			method: "POST",
			data: { user: { email: "john.doe@example.com", password: "topsecret" } },
		});

		expect(r.status).toBe(200);
		expectUser(r.data?.user);
	});

	it("rejects incorrect email", async () => {
		const r = await app.call<{ user: User }>({
			url: "/api/users/login",
			method: "POST",
			data: {
				user: { email: "not.john.doe@example.com", password: "topsecret" },
			},
		});

		expect(r.status).toBe(422);
		expect(r.error).toMatchObject({
			errors: { "email or password": ["is incorrect"] },
		});
	});

	it("rejects incorrect password", async () => {
		const r = await app.call<{ user: User }>({
			url: "/api/users/login",
			method: "POST",
			data: { user: { email: "john.doe@example.com", password: "incorrect" } },
		});

		expect(r.status).toBe(422);
		expect(r.error).toMatchObject({
			errors: { "email or password": ["is incorrect"] },
		});
	});

	it("reports missing fields", async () => {
		const r = await app.call<{ user: User }>({
			url: "/api/users/login",
			method: "POST",
			data: { user: {} },
		});

		expect(r.status).toBe(422);
		expect(r.error).toMatchObject({
			errors: {
				email: ["Required"],
				password: ["Required"],
			},
		});
	});
});
