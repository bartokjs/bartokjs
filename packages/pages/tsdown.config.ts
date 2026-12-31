import { defineConfig } from "tsdown";

export default defineConfig([
	{
		entry: {
			// For the pages and layouts of an app, and its written routes
			index: "./src/index.ts",
			// For the entry of the browser
			client: "./src/entry-client.ts",
			// For a renderer: a UI library's side of the pages
			renderer: "./src/entry-renderer.ts",
			// For a server with a file system: the client's files
			static: "./src/static.ts",
			// For a server that keeps the request's context in an
			// `AsyncLocalStorage`: the one entry with `node:async_hooks`
			"async-context": "./src/entry-async-context.ts",
			// The plugins for Vite
			vite: "./src/vite/index.ts",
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
