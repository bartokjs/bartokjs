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
		],
	},
});
