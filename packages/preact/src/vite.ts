import {
	rendererPlugins,
	type PagesOptions as SharedOptions,
} from "@bartokjs/pages/vite";
import type { Plugin } from "vite";

/** What `pages()` takes: the options of every renderer, and Preact's own. */
export interface PagesOptions extends SharedOptions {
	/**
	 * Whether the pages have parts that wait, with the `Suspense`, `lazy` or
	 * `use` of `preact/compat`. The server then waits for every part and
	 * sends the page when all of it is there. Without it a part that waits
	 * on the server is an error.
	 */
	suspense?: boolean | undefined;
}

/**
 * The pages of an app, rendered with Preact: the plugins of Bartok Pages
 * for Vite, with Preact as the renderer.
 *
 * ```ts
 * import preact from "@preact/preset-vite";
 * import { pages } from "@bartokjs/preact/vite";
 *
 * export default defineConfig({ plugins: [preact(), pages()] });
 * ```
 *
 * Preact's own preset for Vite is the app's to add, and so is what runs the
 * server (vavite, or a platform's plugin).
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
				browser: "@bartokjs/preact/browser",
			},
			package: "@bartokjs/preact",
		},
		rest,
	);
}
