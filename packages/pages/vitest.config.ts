import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Both packages as they are written, as in tsconfig.json.
const sources: [name: string, file: string][] = [
	["@bartokjs/pages/client", "./src/entry-client.ts"],
	["@bartokjs/pages/renderer", "./src/entry-renderer.ts"],
	["@bartokjs/pages/static", "./src/static.ts"],
	["@bartokjs/pages/vite", "./src/vite/index.ts"],
	["@bartokjs/pages", "./src/index.ts"],
	["@bartokjs/preact/server", "../preact/src/server.ts"],
	["@bartokjs/preact/browser", "../preact/src/browser.ts"],
	["@bartokjs/preact/vite", "../preact/src/vite.ts"],
	["@bartokjs/preact", "../preact/src/index.ts"],
];

export default defineConfig({
	resolve: {
		alias: sources.map(([name, file]) => ({
			find: new RegExp(`^${name}$`),
			replacement: fileURLToPath(new URL(file, import.meta.url)),
		})),
	},
	test: {
		include: ["src/**/*.test.ts"],
		// The tests that wait for Vite to see a file change have a limit of
		// their own, of ten seconds for each change, and say what did not
		// change. The test's limit is above it, so that it is theirs that
		// is met on a slow machine.
		testTimeout: 40_000,
	},
});
