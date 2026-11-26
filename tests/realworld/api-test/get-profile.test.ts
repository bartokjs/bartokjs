import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Profile } from "../src/types.ts";
import {
	expectProfile,
	registerJohnDoe,
	startApp,
	type TestApp,
} from "./helpers.ts";

describe("Get Profile API", () => {
	let app: TestApp;
	beforeAll(async () => void (app = await startApp()));
	afterAll(() => app.close());

	it("gets profile", async () => {
		await app.conduit.reset();
		await registerJohnDoe(app);
		const r = await app.call<{ profile: Profile }>({
			url: "/api/profiles/John%20Doe",
		});
		expect(r.status).toBe(200);
		expectProfile(r.data?.profile);
	});
});
