// The plugins for Vite.
export {
	BROWSER_EXPORTS,
	CLIENT_EXPORTS,
	exportsOf,
	routes,
	SERVER_EXPORTS,
	type PagesApi,
	type PluginModule,
	type Renderer,
	type ResolvedRoute,
	type Route,
	type RoutesOptions,
} from "./routes.ts";
export {
	fsRoutes,
	type FsRouteMode,
	type FsRoutesOptions,
} from "./fs-routes.ts";
export {
	removeExports,
	removeExportsFrom,
	type ExportSelection,
	type RemoveExportsOptions,
	type RemoveExportsResult,
} from "./remove-exports.ts";
export {
	rendererPlugins,
	type PagesOptions,
	type RendererPlugin,
} from "./renderer-plugins.ts";
export { prerender, type PrerenderOptions } from "./prerender.ts";
export { headersFile } from "./headers-file.ts";
export { moduleId, type ModuleIdOptions } from "./module-id.ts";
export type { SideFiles } from "./sides.ts";
