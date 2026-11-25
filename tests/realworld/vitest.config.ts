import { defineConfig } from "vitest/config";

// The same API tests, once against the app on Bartok and once against the
// same app on Fastify. See api-test/helpers.ts.
export default defineConfig({
	test: {
		projects: ["bartok", "fastify"].map((name) => ({
			test: {
				name,
				include: ["api-test/**/*.test.ts"],
				env: { IMPL: name },
			},
		})),
	},
});
