import { defineConfig } from "tsdown";

export default defineConfig([
	{
		entry: {
			index: "./src/index.ts",
			compiler: "./src/route-compiler.ts",
			node: "./src/adapter-node/index.ts",
		},
		fixedExtension: false,
		format: ["esm"],
		platform: "node",
		target: "node22",
		sourcemap: true,
		dts: true,
	},
]);
