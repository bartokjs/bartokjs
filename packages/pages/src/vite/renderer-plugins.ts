import type { Plugin } from "vite";
import { fsRoutes, type FsRoutesOptions } from "./fs-routes.ts";
import { routes, type PagesApi, type RoutesOptions } from "./routes.ts";

/**
 * Options of a renderer's plugin (`pages()` of `@bartokjs/preact/vite` or
 * `@bartokjs/react/vite`): the options of `routes()`, and the options of
 * `fsRoutes()` for the pages in files.
 */
export interface PagesOptions extends RoutesOptions {
	/**
	 * The rendering mode of each page from a file. See `mode` of `fsRoutes()`.
	 */
	mode?: FsRoutesOptions["mode"];
	/**
	 * Adds `fsRoutes()`, which provides the pages in the pages folder. Set it
	 * to `false` for an app whose pages all come from another plugin.
	 *
	 * @default true
	 */
	fsRoutes?: boolean;
}

/** A renderer, as `rendererPlugins()` receives it. */
export interface RendererPlugin {
	/** The renderer: see `renderer` of `PagesApi`. */
	renderer: NonNullable<PagesApi["renderer"]>;
	/**
	 * The renderer's package name. Vite bundles the package into the server
	 * build, and the runtime does not import it, so that the renderer and the
	 * app's pages share the same copy of the core.
	 */
	package: string;
}

/**
 * Returns the plugins of an app with pages, which a renderer's package returns
 * from its `pages()`: the renderer's registration, `fsRoutes()`, and
 * `routes()`. Does not include the UI library's own Vite plugin, which the app
 * adds.
 */
export function rendererPlugins(
	given: RendererPlugin,
	options: PagesOptions = {},
): Plugin[] {
	const { mode, fsRoutes: files = true, ...rest } = options;

	return [
		{
			name: `bartok-pages:${given.renderer.name}`,
			api: { bartokPages: { renderer: given.renderer } satisfies PagesApi },
			config: () => ({ ssr: { noExternal: [given.package] } }),
		},
		...(files
			? [
					fsRoutes({
						...(rest.dir !== undefined && { dir: rest.dir }),
						...(mode !== undefined && { mode }),
					}),
				]
			: []),
		...routes(rest),
	];
}
