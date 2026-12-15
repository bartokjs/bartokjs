import { defineConfig } from "vitest/config";

// The core as it is written, as in tsconfig.json.
export default defineConfig({
	resolve: {
		alias: [
			{
				find: /^@bartokjs\/bartok$/,
				replacement: new URL("../bartok/src/index.ts", import.meta.url)
					.pathname,
			},
			{
				find: /^@bartokjs\/bartok\/adapter$/,
				replacement: new URL("../bartok/src/adapter.ts", import.meta.url)
					.pathname,
			},
			{
				find: /^@bartokjs\/bartok\/server-base$/,
				replacement: new URL(
					"../bartok/src/serve/server-base.ts",
					import.meta.url,
				).pathname,
			},
		],
	},
});
