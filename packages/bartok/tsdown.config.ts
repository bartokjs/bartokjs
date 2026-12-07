import { defineConfig } from "tsdown";

export default defineConfig([
	{
		entry: {
			index: "./src/index.ts",
			adapter: "./src/adapter.ts",
			client: "./src/client.ts",
			compiler: "./src/route-compiler.ts",
			node: "./src/adapter-node/index.ts",
			bun: "./src/adapter-bun/index.ts",
			cloudflare: "./src/adapter-cloudflare/index.ts",
			deno: "./src/adapter-deno/index.ts",
			"disk-storage": "./src/disk-storage/index.ts",
			fastly: "./src/adapter-fastly/index.ts",
			fetch: "./src/adapter-fetch/index.ts",
			multipart: "./src/multipart/index.ts",
			"s3-storage": "./src/s3-storage/index.ts",
			serve: "./src/serve/serve-stub.ts",
			"serve-node": "./src/serve/serve-node.ts",
			"serve-bun": "./src/serve/serve-bun.ts",
			"serve-deno": "./src/serve/serve-deno.ts",
			session: "./src/session/index.ts",
			sse: "./src/sse/index.ts",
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
