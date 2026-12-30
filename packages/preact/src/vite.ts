import {
	rendererPlugins,
	type PagesOptions as SharedOptions,
} from "@bartokjs/pages/vite";
import type { Plugin } from "vite";

/**
 * Options of `pages()`: the options that every renderer has, and Preact's own.
 */
export interface PagesOptions extends SharedOptions {
	/**
	 * Enables parts that suspend, through `Suspense`, `lazy`, or `use` from
	 * `preact/compat`. The server then waits for every part, and sends the page
	 * when it is complete. Without this option, a part that suspends on the
	 * server throws an error. `<ClientOnly>` is then a `Suspense` boundary
	 * too.
	 */
	suspense?: boolean | undefined;
}

/**
 * Returns the Vite plugins of Bartok Pages, with Preact as the renderer.
 *
 * ```ts
 * import preact from "@preact/preset-vite";
 * import { pages } from "@bartokjs/preact/vite";
 *
 * export default defineConfig({ plugins: [preact(), pages()] });
 * ```
 *
 * Does not include Preact's own Vite preset, or a plugin that runs the server
 * entry (vavite, or a platform's plugin). The app adds those itself.
 */
export function pages(options: PagesOptions = {}): Plugin[] {
	const { suspense, ...rest } = options;

	return rendererPlugins(
		{
			renderer: {
				name: "preact",
				server:
					suspense === true
						? "@bartokjs/preact/server-suspense"
						: "@bartokjs/preact/server",
				browser:
					suspense === true
						? "@bartokjs/preact/browser-suspense"
						: "@bartokjs/preact/browser",
			},
			package: "@bartokjs/preact",
		},
		rest,
	);
}
