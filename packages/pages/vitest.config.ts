import { defineConfig } from "vitest/config";

// Both packages as they are written, as in tsconfig.json.
const sources: [name: string, file: string][] = [
	["@bartokjs/pages/client", "./src/entry-client.ts"],
	["@bartokjs/pages/renderer", "./src/entry-renderer.ts"],
	["@bartokjs/pages/vite", "./src/vite/index.ts"],
	["@bartokjs/pages", "./src/index.ts"],
	["@bartokjs/pages-preact/server", "../pages-preact/src/server.ts"],
	["@bartokjs/pages-preact/browser", "../pages-preact/src/browser.ts"],
	["@bartokjs/pages-preact/vite", "../pages-preact/src/vite.ts"],
	["@bartokjs/pages-preact", "../pages-preact/src/index.ts"],
];

export default defineConfig({
	resolve: {
		alias: sources.map(([name, file]) => ({
			find: new RegExp(`^${name}$`),
			replacement: new URL(file, import.meta.url).pathname,
		})),
	},
	test: {
		include: ["src/**/*.test.ts"],
	},
});
