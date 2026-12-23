import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The core as it is written, as in tsconfig.json.
const sources: [name: string, file: string][] = [
	["@bartokjs/pages/client", "../pages/src/entry-client.ts"],
	["@bartokjs/pages/renderer", "../pages/src/entry-renderer.ts"],
	["@bartokjs/pages/vite", "../pages/src/vite/index.ts"],
	["@bartokjs/pages", "../pages/src/index.ts"],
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
	},
});
