import { fileURLToPath } from "node:url";
import { fsRoutes, routes } from "@bartokjs/pages/vite";
import { preactRenderer } from "@bartokjs/pages-preact/vite";
import { vavite } from "vavite";
import { defineConfig } from "vite";

// The two packages as they are written, not as they were last built, so
// that a change in one shows here at once: `paths` in tsconfig.json says
// the same to the type checker. Their plugins, above, are the exception:
// this file is read before anything here applies, so they are what was
// built (`pnpm build`, or `pnpm dev` at the root).
const sources: [name: string, file: string][] = [
	["@bartokjs/pages/client", "pages/src/entry-client.ts"],
	["@bartokjs/pages/renderer", "pages/src/entry-renderer.ts"],
	["@bartokjs/pages", "pages/src/index.ts"],
	["@bartokjs/pages-preact/server", "pages-preact/src/server.ts"],
	["@bartokjs/pages-preact/browser", "pages-preact/src/browser.ts"],
	["@bartokjs/pages-preact", "pages-preact/src/index.ts"],
];

export default defineConfig({
	appType: "custom",
	resolve: {
		alias: sources.map(([name, file]) => ({
			find: new RegExp(`^${name}$`),
			replacement: fileURLToPath(
				new URL(`../packages/${file}`, import.meta.url),
			),
		})),
	},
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
