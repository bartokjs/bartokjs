import preact, { type PreactPluginOptions } from "@preact/preset-vite";
import type { Plugin } from "vite";
import type { PagesApi } from "@bartokjs/pages/vite";

/** What `preactRenderer()` takes: the options of Preact's plugin, and its own. */
export interface PreactRendererOptions extends PreactPluginOptions {
	/**
	 * Whether the pages have parts that wait, with the `Suspense`, `lazy` or
	 * `use` of `preact/compat`. The server then waits for every part and
	 * sends the page when all of it is there. Without it a part that waits
	 * on the server is an error.
	 */
	suspense?: boolean | undefined;
}

/**
 * Preact as a renderer of pages: Preact's own plugins for Vite, and the
 * two modules that the written routes import, given under the name
 * `"preact"`.
 *
 * The package is a part of what Vite builds for the server, and not left
 * for Node to import: it has to be the same core that the app's pages
 * are given.
 */
export function preactRenderer(options: PreactRendererOptions = {}): Plugin[] {
	const { suspense, ...preset } = options;
	const api: PagesApi = {
		renderer: {
			name: "preact",
			server:
				suspense === true
					? "@bartokjs/preact/server-suspense"
					: "@bartokjs/preact/server",
			browser: "@bartokjs/preact/browser",
		},
	};

	return [
		...preact(preset),
		{
			name: "bartok-pages:preact",
			api: { bartokPages: api },
			config: () => ({ ssr: { noExternal: ["@bartokjs/preact"] } }),
		},
	];
}
