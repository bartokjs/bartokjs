// A module asked for with `?assets` is what it needs in a document: the
// plugin for Vite answers the import.
declare module "*?assets" {
	const assets: import("./assets.ts").Assets;
	export default assets;
}
