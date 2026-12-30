// The modules that a plugin of Vite's config makes.

/** The index of the search, which `search-index.ts` builds. */
declare module "virtual:search-index" {
	const index: import("./search.ts").SearchIndex;
	export default index;
}

/**
 * The types that are shown over the names of the docs' snippets, which
 * `type-hovers.ts` builds. The server's alone.
 */
declare module "virtual:type-hovers" {
	const hovers: import("./type-hovers.ts").Hovers;
	export default hovers;
}
