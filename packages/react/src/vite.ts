import {
	rendererPlugins,
	type PagesOptions as SharedOptions,
} from "@bartokjs/pages/vite";
import type { Plugin, ResolvedConfig } from "vite";

/** What `pages()` takes: the options of every renderer, and React's own. */
export interface PagesOptions extends SharedOptions {
	/**
	 * The module that the browser runs before any page, in development: what
	 * the fast refresh of React's plugin for Vite needs to be there first.
	 * `false` for none.
	 *
	 * @default that of the plugin for React that the app has:
	 *   `@vitejs/plugin-react/preamble` or
	 *   `@vitejs/plugin-react-swc/preamble`, and none without either.
	 */
	preamble?: string | false;
}

/**
 * The pages of an app, rendered with React: the plugins of Bartok Pages for
 * Vite, with React as the renderer.
 *
 * ```ts
 * import react from "@vitejs/plugin-react";
 * import { pages } from "@bartokjs/react/vite";
 *
 * export default defineConfig({ plugins: [react(), pages()] });
 * ```
 *
 * React's own plugin for Vite is the app's to add, and so is what runs the
 * server (vavite, or a platform's plugin).
 */
export function pages(options: PagesOptions = {}): Plugin[] {
	const { preamble, ...rest } = options;

	return rendererPlugins(
		{
			renderer: {
				name: "react",
				server: "@bartokjs/react/server",
				browser: "@bartokjs/react/browser",
				preamble:
					preamble === undefined
						? preambleOf
						: preamble === false
							? undefined
							: preamble,
			},
			package: "@bartokjs/react",
		},
		rest,
	);
}

// The preamble of the plugin for React that is among the app's plugins, by
// the names of its plugins: a module of the plugin's own, which is empty in
// a build.
function preambleOf(config: ResolvedConfig): string | undefined {
	for (const { name } of config.plugins) {
		if (name.startsWith("vite:react-swc")) {
			return "@vitejs/plugin-react-swc/preamble";
		}
		if (
			name === "vite:react-virtual-preamble" ||
			name.startsWith("vite:react-refresh")
		) {
			return "@vitejs/plugin-react/preamble";
		}
	}
	return undefined;
}
