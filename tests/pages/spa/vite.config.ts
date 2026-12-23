import { pages as preactPages } from "@bartokjs/preact/vite";
import { pages as reactPages } from "@bartokjs/react/vite";
import preact from "@preact/preset-vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// An app without a server (`spa`), for both renderers, as the app of the
// folder outside is: written for React, and for Preact `react` is
// `preact/compat` and what the pages import of the renderer is Preact's.
// Vite's own `index.html` is the document of every page, and no plugin
// runs a server.
const renderer = process.env.RENDERER === "preact" ? "preact" : "react";

// `index.html` names one entry, and each renderer has its own, which
// imports its written routes.
const entry: Plugin = {
	name: "spa-entry",
	transformIndexHtml: {
		order: "pre",
		handler: (html) => html.replace("/src/main.ts", `/src/main.${renderer}.ts`),
	},
};

export default defineConfig({
	cacheDir: `node_modules/.vite-spa-${renderer}`,
	resolve: {
		alias:
			renderer === "preact"
				? [{ find: /^@bartokjs\/react$/, replacement: "@bartokjs/preact" }]
				: [],
	},
	build: { outDir: `dist/${renderer}` },
	plugins: [
		entry,
		renderer === "preact" ? preact() : react(),
		(renderer === "preact" ? preactPages : reactPages)({
			spa: true,
			trailingSlash: "redirect",
			file: `src/routes.${renderer}.gen.ts`,
			clientFile: `src/routes.${renderer}.client.gen.ts`,
		}),
	],
});
