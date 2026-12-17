import preact, { type PreactPluginOptions } from "@preact/preset-vite";
import type { Plugin } from "vite";
import type { PagesApi } from "@bartokjs/pages/vite";

/**
 * Preact as a renderer of pages: Preact's own plugins for Vite, and the
 * two modules that the written routes import, given under the name
 * `"preact"`.
 *
 * The package is a part of what Vite builds for the server, and not left
 * for Node to import: it has to be the same core that the app's pages
 * are given.
 */
export function preactRenderer(options?: PreactPluginOptions): Plugin[] {
	const api: PagesApi = {
		renderer: {
			name: "preact",
			server: "@bartokjs/pages-preact/server",
			browser: "@bartokjs/pages-preact/browser",
		},
	};

	return [
		...preact(options),
		{
			name: "bartok-pages:preact",
			api: { bartokPages: api },
			config: () => ({ ssr: { noExternal: ["@bartokjs/pages-preact"] } }),
		},
	];
}
