import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { User } from "../src/types.ts";
import {
	expectInvalidFields,
	expectUser,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";
describe("Registration API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	beforeEach(() => app.conduit.reset());

	it("registers user", async () => {
		const r = await app.call<{ user: User }>({
			url: "/api/users",
			method: "POST",
			data: {
				user: {
					username: "John Doe",
					email: "john.doe@example.com",
					password: "topsecret",
				},
			},
		});

		expect(r.status).toBe(201);
		expectUser(r.data?.user);
	});

	describe("rejects duplicate", () => {
		beforeEach(async () => {
			await registerJohnDoe(app);
		});

		it("user name", async () => {
			const r = await app.call<{ user: User }>({
				url: "/api/users",
				method: "POST",
				data: {
					user: {
						username: "John Doe",
						email: "not.john.doe@example.com",
						password: "topsecret",
					},
				},
			});

			expect(r.status).toBe(422);
			expect(r.error).toMatchObject({
				errors: { username: ["is already taken"] },
			});
		});

		it("e-mail address", async () => {
			const r = await app.call<{ user: User }>({
				url: "/api/users",
				method: "POST",
				data: {
					user: {
						username: "Not John Doe",
						email: "john.doe@example.com",
						password: "topsecret",
					},
				},
			});

			expect(r.status).toBe(422);
			expect(r.error).toMatchObject({
				errors: { email: ["is already taken"] },
			});
		});

		it("user name and e-mail address", async () => {
			const r = await app.call<{ user: User }>({
				url: "/api/users",
				method: "POST",
				data: {
					user: {
						username: "John Doe",
						email: "john.doe@example.com",
						password: "topsecret",
					},
				},
			});

			expect(r.status).toBe(422);
			expect(r.error).toMatchObject({
				errors: { username: ["is already taken"], email: ["is already taken"] },
			});
		});
	});

	describe("rejects invalid", () => {
		const user = {
			username: "John Doe",
			email: "john.doe@example.com",
			password: "topsecret",
		};

		const inputs = [
			{
				name: "username",
				data: { user: { ...user, username: "" } },
				fields: ["username"],
			},
			{
				name: "email",
				data: { user: { ...user, email: "not-a-valid-email" } },
				fields: ["email"],
			},
			{
				name: "password",
				data: { user: { ...user, password: "short" } },
				fields: ["password"],
			},
			{
				name: "email, username, and password all at once",
				data: {
					user: { username: "", email: "invalid-email", password: "short" },
				},
				fields: ["username", "email", "password"],
			},
			{
				name: "missing fields",
				data: {
					user: {},
				},
				fields: ["username", "email", "password"],
			},
		];

		inputs.forEach((input) => {
			it(input.name, async () => {
				const r = await app.call<{ user: User }>({
					url: "/api/users",
					method: "POST",
					data: input.data,
				});

				expect(r.status).toBe(422);
				expectInvalidFields(r.error, input.fields);
			});
		});
	});
});
