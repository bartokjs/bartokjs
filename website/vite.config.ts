import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pages } from "@bartokjs/preact/vite";
import preact from "@preact/preset-vite";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";
import { FOLDERS, pathOfFile } from "./src/doc-paths.ts";
import { buildSearchIndex } from "./src/search-index.ts";

const repository = fileURLToPath(new URL("..", import.meta.url));

// The site's path of every Markdown file in the folders of documentation.
function docPaths(): string[] {
	return FOLDERS.flatMap(({ folder }) =>
		globSync(`${folder}/**/*.md`, { cwd: repository }),
	)
		.map((file) => pathOfFile(file.replaceAll("\\", "/")))
		.filter((path) => path !== undefined);
}

// The index of the search as a module, which the browser imports when
// the search is first used: a file of its own in the build, with a hash in
// its name. In development it is built when it is first asked for, and is
// as old as that until Vite is started again.
function searchIndex(): Plugin {
	const id = "virtual:search-index";
	return {
		name: "website:search-index",
		resolveId(source) {
			return source === id ? `\0${id}` : undefined;
		},
		load(loaded) {
			if (loaded !== `\0${id}`) return undefined;
			// As JSON in a string, which an engine reads faster than the same
			// as an object of JavaScript.
			const json = JSON.stringify(buildSearchIndex());
			return {
				code: `export default JSON.parse(${JSON.stringify(json)});`,
				// No source map: in development Vite would send one with the
				// module, several times its size.
				map: { mappings: "" },
			};
		},
	};
}

export default defineConfig({
	plugins: [
		preact(),
		searchIndex(),
		// A static site: the build writes every page as a file. The pages of
		// the documentation are one page of the app with a path parameter, so
		// each is named here, by its Markdown file.
		pages({
			prerender: {
				paths: (routes) => [
					...routes
						.map((route) => route.pattern)
						.filter((pattern) => !pattern.includes("{")),
					...docPaths(),
				],
				notFound: true,
			},
		}),
		vavite(),
	],
});
