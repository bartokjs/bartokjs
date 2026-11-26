import { defineConfig } from "vitest/config";

// The same API tests, once against the app on Bartok and once against the
// same app on Fastify. See api-test/helpers.ts.
//
// When Vitest itself runs on Bun (`pnpm run on-bun`), they run against the
// app on Bartok behind the Bun adapter. The tests reach into the store, so
// the server has to be in their process.
const projects = "bun" in process.versions ? ["bun"] : ["bartok", "fastify"];

export default defineConfig({
	test: {
		projects: projects.map((name) => ({
			test: {
				name,
				include: ["api-test/**/*.test.ts"],
				env: { IMPL: name },
			},
		})),
	},
});
