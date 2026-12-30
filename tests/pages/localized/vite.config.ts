import { pages as preactPages } from "@bartokjs/preact/vite";
import { pages as reactPages } from "@bartokjs/react/vite";
import preact from "@preact/preset-vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig } from "vite";

// An app with localized routes (`addresses`), for both renderers, as the
// app of the folder outside is: written for React, and for Preact `react`
// is `preact/compat` and what the pages import of the renderer is Preact's.
const renderer = process.env.RENDERER === "preact" ? "preact" : "react";
const dist = `dist/${renderer}`;

export default defineConfig({
	appType: "custom",
	cacheDir: `node_modules/.vite-localized-${renderer}`,
	resolve: {
		alias:
			renderer === "preact"
				? [{ find: /^@bartokjs\/react$/, replacement: "@bartokjs/preact" }]
				: [],
	},
	environments: {
		client: {
			build: {
				outDir: `${dist}/client`,
				rolldownOptions: {
					input: { "entry.client": `/src/entry.client.${renderer}.ts` },
				},
			},
		},
		ssr: { build: { outDir: `${dist}/server` } },
	},
	// As an app outside this repository has it: left for Node to import.
	// Here Vite would put it into the bundle, as it does with every package
	// that is a link.
	ssr: { external: ["bartokjs"] },
	plugins: [
		renderer === "preact" ? preact() : react(),
		(renderer === "preact" ? preactPages : reactPages)({
			file: `src/routes.${renderer}.gen.ts`,
			clientFile: `src/routes.${renderer}.client.gen.ts`,
			clientEntry: `src/entry.client.${renderer}.ts`,
			// The pages' addresses, for the server's routes and the browser's.
			addresses: { module: "src/addresses.ts", export: "site" },
			// What the server has for them: a chain for an address, and the
			// language that a visitor chose.
			localized: { module: "src/localized.server.ts", export: "localized" },
			trailingSlash: "redirect",
			// One page at an address of its own is written as a file, and the
			// 404 page once for each language's folder, for a host of files
			// that sends the nearest one.
			prerender: {
				paths: ["/tr/hakkinda"],
				notFound: ["/404", "/tr/404"],
				command: `node ${dist}/server/entry.server.${renderer}.js`,
			},
		}),
		vavite({ entries: [{ entry: `/src/entry.server.${renderer}.ts` }] }),
	],
});
