import { fsRoutes, routes } from "@bartokjs/pages/vite";
import { preactRenderer } from "@bartokjs/preact/vite";
import { reactRenderer } from "@bartokjs/react/vite";
import { vavite } from "vavite";
import { defineConfig } from "vite";

// One app for both renderers. It is written for React; for Preact `react`
// is `preact/compat` (Preact's preset for Vite sees to that) and what the
// pages import of the renderer is Preact's.
//
// What the plugins write names the renderer, so each has files of its own,
// and an entry for the server and one for the browser that import them.
const renderer = process.env.RENDERER === "preact" ? "preact" : "react";

export default defineConfig({
	appType: "custom",
	// What Vite keeps of the dependencies is not the same for the two.
	cacheDir: `node_modules/.vite-${renderer}`,
	resolve: {
		alias:
			renderer === "preact"
				? [{ find: /^@bartokjs\/react$/, replacement: "@bartokjs/preact" }]
				: [],
	},
	environments: {
		client: {
			build: {
				manifest: true,
				outDir: `dist/${renderer}/client`,
				rolldownOptions: {
					input: {
						"entry.client": `/src/entry.client.${renderer}.ts`,
					},
				},
			},
		},
		ssr: {
			build: {
				outDir: `dist/${renderer}/server`,
			},
		},
	},
	plugins: [
		renderer === "preact" ? preactRenderer() : reactRenderer(),
		vavite({ entries: [{ entry: `/src/entry.server.${renderer}.ts` }] }),
		fsRoutes(),
		routes({
			file: `src/routes.${renderer}.gen.ts`,
			clientFile: `src/routes.${renderer}.client.gen.ts`,
			clientEntry: `src/entry.client.${renderer}.ts`,
			context: { module: "src/shared.ts", export: "shared" },
		}),
	],
});
