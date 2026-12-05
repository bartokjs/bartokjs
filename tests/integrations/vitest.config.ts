import { defineConfig } from "vitest/config";

// When Vitest itself runs on Bun (`pnpm run on-bun`), `serve()` is to be the
// one for Bun: Vite resolves the packages of the workspace by itself, and
// would take the entry for Node.
const onBun = "bun" in process.versions;

export default defineConfig({
	ssr: onBun
		? {
				resolve: {
					conditions: ["bun", "module", "node", "development|production"],
				},
			}
		: {},
});
