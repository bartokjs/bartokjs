// The modules that a plugin of Vite's config makes.

/** The index of the search, which `search-index.ts` builds. */
declare module "virtual:search-index" {
	const index: import("./search.ts").SearchIndex;
	export default index;
}
