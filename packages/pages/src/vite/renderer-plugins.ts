import type { Plugin } from "vite";
import { fsRoutes, type FsRoutesOptions } from "./fs-routes.ts";
import { routes, type PagesApi, type RoutesOptions } from "./routes.ts";

/**
 * What the plugin of a renderer takes (`pages()` of `@bartokjs/preact/vite`
 * or of `@bartokjs/react/vite`): the options of `routes()`, and what
 * `fsRoutes()` takes for the pages of files.
 */
export interface PagesOptions extends RoutesOptions {
	/**
	 * Says who renders each page of a file: see `mode` of `fsRoutes()`.
	 */
	mode?: FsRoutesOptions["mode"];
	/**
	 * `false` for an app none of whose pages is a file of the folder of the
	 * pages: another plugin gives them all.
	 *
	 * @default true
	 */
	fsRoutes?: boolean;
}

/** A renderer as `rendererPlugins()` takes it. */
export interface RendererPlugin {
	/** The renderer: see `renderer` of `PagesApi`. */
	renderer: NonNullable<PagesApi["renderer"]>;
	/**
	 * The renderer's package, by its name. It is a part of what Vite builds
	 * for the server, and not left for the runtime to import: it has to be
	 * the same core that the app's pages are given.
	 */
	package: string;
}

/**
 * The plugins of an app with pages, for the package of a renderer to give
 * as one: the renderer, the pages of files, and what writes the routes.
 * The plugin of the UI library itself is the app's to add.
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
