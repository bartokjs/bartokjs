import { defineConfig } from "vitest/config";

// The app's own configuration (vite.config.ts) is not Vitest's: the tests
// start Vite themselves, as a program of its own.
export default defineConfig({
	test: {
		include: ["ci.test.ts", "spa.test.ts", "localized.test.ts"],
		testTimeout: 30_000,
		hookTimeout: 180_000,
	},
});
