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

// With `ADDRESSES=1` the pages under `/intl` have localized addresses
// (`src/addresses.ts`), and the browser finds every page with the finder of
// those, which asks the app for the language that the visitor chose
// (`src/language.ts`). It is a build of its own, with its own generated
// routes.
const localized = process.env.ADDRESSES === "1";
const name = localized ? `${renderer}.localized` : renderer;

// `index.html` names one entry, and each renderer has its own, which
// imports its written routes.
const entry: Plugin = {
	name: "spa-entry",
	transformIndexHtml: {
		order: "pre",
		handler: (html) => html.replace("/src/main.ts", `/src/main.${name}.ts`),
	},
};

export default defineConfig({
	cacheDir: `node_modules/.vite-spa-${name}`,
	// Vite looks for the dependencies in what `index.html` names, before
	// any plugin has changed it, and `/src/main.ts` is no file. Without the
	// entry it finds none when it starts, and one that it finds while a
	// page loads has the browser's requests refused ("Outdated Optimize
	// Dep") where nothing was cached yet, as on a CI runner.
	optimizeDeps: { entries: [`src/main.${name}.ts`] },
	resolve: {
		alias:
			renderer === "preact"
				? [{ find: /^@bartokjs\/react$/, replacement: "@bartokjs/preact" }]
				: [],
	},
	build: { outDir: `dist/${name}` },
	plugins: [
		entry,
		renderer === "preact" ? preact() : react(),
		(renderer === "preact" ? preactPages : reactPages)({
			spa: true,
			trailingSlash: "redirect",
			file: `src/routes.${name}.gen.ts`,
			clientFile: `src/routes.${name}.client.gen.ts`,
			...(localized && {
				addresses: { module: "src/addresses.ts", export: "site" },
				clientLanguage: { module: "src/language.ts", export: "chosen" },
			}),
		}),
	],
});
