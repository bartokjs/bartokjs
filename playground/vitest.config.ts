import { defineConfig } from "vitest/config";

// The tests are of what is in `src/lib/`, and need nothing of the app: not
// the plugins of `vite.config.ts`, which this file is found before.
export default defineConfig({
	test: {
		include: ["src/**/*.test.ts"],
	},
});
