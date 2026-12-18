import { defineConfig } from "tsdown";

export default defineConfig([
	{
		entry: {
			// For the pages and components of an app
			index: "./src/index.ts",
			// The two halves of the renderer, which the written routes import
			server: "./src/server.ts",
			// The server's half for pages with parts that wait
			"server-suspense": "./src/server-suspense.ts",
			browser: "./src/browser.ts",
			// The plugin for Vite
			vite: "./src/vite.ts",
		},
		tsconfig: "./tsconfig.build.json",
		fixedExtension: false,
		format: ["esm"],
		platform: "node",
		target: "node22",
		sourcemap: true,
		dts: true,
	},
]);
