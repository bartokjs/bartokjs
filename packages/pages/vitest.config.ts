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
			replacement: new URL(file, import.meta.url).pathname,
		})),
	},
	test: {
		include: ["src/**/*.test.ts"],
	},
});
