import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The core as it is written, as in tsconfig.json.
export default defineConfig({
	resolve: {
		alias: [
			{
				find: /^bartokjs$/,
				replacement: fileURLToPath(
					new URL("../bartokjs/src/index.ts", import.meta.url),
				),
			},
			{
				find: /^bartokjs\/adapter$/,
				replacement: fileURLToPath(
					new URL("../bartokjs/src/adapter.ts", import.meta.url),
				),
			},
			{
				find: /^bartokjs\/server-base$/,
				replacement: fileURLToPath(
					new URL("../bartokjs/src/serve/server-base.ts", import.meta.url),
				),
			},
		],
	},
});
