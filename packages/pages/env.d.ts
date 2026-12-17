// For the `types` of an app's tsconfig: `"@bartokjs/pages/env"`.
//
// A module asked for with `?assets` is what it needs in a document: the
// plugin for Vite answers the import. The written routes have such imports.
declare module "*?assets" {
	const assets: import("@bartokjs/pages").Assets;
	export default assets;
}
