import { defineConfig } from "tsdown";

export default defineConfig([
	{
		entry: {
			index: "./src/index.ts",
			client: "./src/client.ts",
			compiler: "./src/route-compiler.ts",
			node: "./src/adapter-node/index.ts",
			bun: "./src/adapter-bun/index.ts",
			deno: "./src/adapter-deno/index.ts",
			static: "./src/static/index.ts",
		},
		fixedExtension: false,
		format: ["esm"],
		platform: "node",
		target: "node22",
		sourcemap: true,
		dts: true,
	},
]);
