import {
	rendererPlugins,
	type PagesOptions as SharedOptions,
} from "@bartokjs/pages/vite";
import type { Plugin, ResolvedConfig } from "vite";

/**
 * Options of `pages()`: the options that every renderer has, and React's own.
 */
export interface PagesOptions extends SharedOptions {
	/**
	 * The module that the browser runs before any page in development, which
	 * the fast refresh of React's Vite plugin requires. `false` imports none.
	 *
	 * @default the preamble of the React plugin that the app has:
	 *   `@vitejs/plugin-react/preamble` or
	 *   `@vitejs/plugin-react-swc/preamble`, and none without either.
	 */
	preamble?: string | false;
}

/**
 * Returns the Vite plugins of Bartok Pages, with React as the renderer.
 *
 * ```ts
 * import react from "@vitejs/plugin-react";
 * import { pages } from "@bartokjs/react/vite";
 *
 * export default defineConfig({ plugins: [react(), pages()] });
 * ```
 *
 * Does not include React's own Vite plugin, or a plugin that runs the server
 * entry (vavite, or a platform's plugin). The app adds those itself.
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
