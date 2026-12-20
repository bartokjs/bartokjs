import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { User } from "../src/types.ts";
import { startApp, type TestApp } from "./helpers.ts";

// Not part of the RealWorld API tests: each of the apps says how large a
// body may be, in its own way, and this holds them to it.
//
// In a file of its own, with nothing after the one request: the app on
// Hono answers before it has read the body, and the request that comes
// next on the same connection is sometimes cut off (`ECONNRESET`).
describe("A body that is too large", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	// The apps on the other frameworks answer before the body is read and
	// close the connection. A client that is still writing may then be cut
	// off before it has read the answer, now and then: that is a refusal
	// too, and theirs to give so. The answer of the app on Bartok arrives.
	const others = /^(?:fastify|hono|elysia)/.test(process.env.IMPL ?? "");
	const cutOff = (error: unknown) => {
		const { code, cause } = error as {
			code?: string;
			cause?: { code?: string };
		};
		return ["ECONNRESET", "EPIPE"].includes(code ?? cause?.code ?? "");
	};

	it("is refused with a 413, and nothing is stored", async () => {
		const status = await app
			.call<{ user: User }>({
				url: "/api/users",
				method: "POST",
				data: {
					user: {
						username: "John Doe",
						email: "john.doe@example.com",
						password: "x".repeat(1024 * 1024),
					},
				},
			})
			.then(
				(r) => r.status,
				(error: unknown) => {
					if (others && cutOff(error)) return "cut off";
					throw error;
				},
			);

		expect(others ? [413, "cut off"] : [413]).toContain(status);
		expect(
			await app.conduit.users.findByEmail("john.doe@example.com"),
		).toBeNull();
	});
});
