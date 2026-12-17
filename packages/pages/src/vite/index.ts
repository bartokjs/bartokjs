// The plugins for Vite.
export {
	routes,
	SERVER_EXPORTS,
	type RakkasApi,
	type Renderer,
	type ResolvedRoute,
	type Route,
	type RoutesOptions,
} from "./routes.ts";
export { fsRoutes, type FsRoutesOptions } from "./fs-routes.ts";
export {
	removeExports,
	removeExportsFrom,
	type ExportSelection,
	type RemoveExportsOptions,
	type RemoveExportsResult,
} from "./remove-exports.ts";
export { moduleId, type ModuleIdOptions } from "./module-id.ts";
