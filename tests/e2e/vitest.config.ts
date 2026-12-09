import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// A platform is started for a file, which takes its time.
		hookTimeout: 120_000,
	},
});
