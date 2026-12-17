import { vavite } from "vavite";
import { defineConfig } from "vite";
import { preactRenderer } from "./src/lib/preact/vite.ts";
import { fsRoutes } from "./src/lib/vite/fs-routes.ts";
import { routes } from "./src/lib/vite/routes.ts";

export default defineConfig({
	appType: "custom",
	environments: {
		client: {
			build: {
				manifest: true,
				outDir: "dist/client",
				rolldownOptions: {
					input: {
						"entry.client": "/src/entry.client.tsx",
					},
				},
			},
		},
		ssr: {
			build: {
				outDir: "dist/server",
			},
		},
	},

	// The pages of `src/routes`, written into `src/routes.gen.ts` and
	// `src/routes.client.gen.ts`, and rendered with Preact.
	plugins: [preactRenderer(), vavite(), fsRoutes(), routes()],
});
