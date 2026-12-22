// For the `types` of an app's tsconfig: `"@bartokjs/pages/env"`.
//
// A module asked for with `?assets` is what it needs in a document: the
// plugin for Vite answers the import. The written routes have such imports.
declare module "*?assets" {
	const assets: import("@bartokjs/pages").Assets;
	export default assets;
}

// What the plugin for Vite says of where a module is, in every environment:
// whether Vite is serving (`vite`, `vite preview`) or the module was built,
// and the name of the environment (`"client"`, `"ssr"`, or what a platform's
// plugin calls its own).
interface ImportMetaEnv {
	readonly COMMAND: "build" | "serve";
	readonly ENVIRONMENT: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}
