import { fileURLToPath } from "node:url";
import { rendererPlugins } from "@bartokjs/pages/vite";
import solid from "@solidjs/vite-plugin";
import { vavite } from "vavite";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The package for pages as it is written, not as it was last built, so that
// a change in it shows here at once: `paths` in tsconfig.json says the same
// to the type checker. Its plugins, above, are the exception: this file is
// read before anything here applies, so they are what was built
// (`pnpm build`, or `pnpm dev` at the root).
const sources: [name: string, file: string][] = [
	["@bartokjs/pages/client", "pages/src/entry-client.ts"],
	["@bartokjs/pages/renderer", "pages/src/entry-renderer.ts"],
	["@bartokjs/pages/static", "pages/src/static.ts"],
	["@bartokjs/pages", "pages/src/index.ts"],
];

export default defineConfig({
	resolve: {
		alias: sources.map(([name, file]) => ({
			find: new RegExp(`^${name}$`),
			replacement: here(`../../packages/${file}`),
		})),
	},

	// Solid's own plugin, told that the app is rendered on the server (code
	// that can be taken over in the browser, and code that writes HTML for
	// the server), the pages of `src/routes` rendered with Solid, and vavite,
	// which runs the server's entry inside Vite's server.
	//
	// The renderer is no package yet: its two halves are files of this app
	// (`src/renderer`), named to the plugins of the pages as a renderer's own
	// `pages()` would name its package's.
	plugins: [
		solid({ ssr: true }),
		rendererPlugins(
			{
				renderer: {
					name: "solid",
					server: here("./src/renderer/server.ts"),
					browser: here("./src/renderer/browser.ts"),
				},
				package: "@bartokjs/pages",
			},
			{
				// What the server's entry uses before the pages is in the
				// types of every page and layout: `context` names the chain.
				context: { module: "src/shared.ts", export: "shared" },
				// One page is the browser's to render.
				mode: (route) => (route.pattern === "/client" ? "client" : undefined),
			},
		),
		vavite(),
	],
});
