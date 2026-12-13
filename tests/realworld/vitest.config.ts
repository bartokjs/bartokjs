import { defineConfig } from "vitest/config";

// The same API tests, against the app on Bartok and against the same app
// on Fastify, on Hono and on Elysia, and against the four variants of
// those that the load is run against as well. See api-test/helpers.ts.
//
// When Vitest itself runs on Bun (`pnpm run on-bun`), they run against the
// app on Bartok behind the Bun adapter, and against the apps on Hono and on
// Elysia on Bun's own server. The tests reach into the store, so the server
// has to be in their process.
const projects =
	"bun" in process.versions
		? ["bun", "hono-bun", "elysia-bun", "elysia-bun-fast-jwt"]
		: [
				"bartok",
				"bartok-uws",
				"fastify",
				"fastify-plain-json",
				"hono",
				"hono-fast-jwt",
				"elysia",
				"elysia-fast-jwt",
			];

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
