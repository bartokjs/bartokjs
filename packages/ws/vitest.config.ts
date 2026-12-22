import { defineConfig } from "vitest/config";

// The core as it is written, as in tsconfig.json.
export default defineConfig({
	resolve: {
		alias: [
			{
				find: /^bartokjs$/,
				replacement: new URL("../bartokjs/src/index.ts", import.meta.url)
					.pathname,
			},
		],
	},
});
