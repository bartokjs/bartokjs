import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pages } from "@bartokjs/preact/vite";
import preact from "@preact/preset-vite";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";
import { FOLDERS, ORIGIN, pathOfFile } from "./src/doc-paths.ts";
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

// The two files that a search engine asks a site for, written into the
// client's build: prerendering writes pages alone, and a file in `public`
// would say the site's address a second time. The sitemap has the home
// page and every page of the documentation.
function crawlerFiles(): Plugin {
	return {
		name: "website:crawler-files",
		applyToEnvironment: (environment) => environment.name === "client",
		generateBundle() {
			const urls = ["/", ...docPaths().sort()].map(
				(path) => `\t<url><loc>${ORIGIN}${path}</loc></url>\n`,
			);
			this.emitFile({
				type: "asset",
				fileName: "sitemap.xml",
				source:
					'<?xml version="1.0" encoding="UTF-8"?>\n' +
					'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
					urls.join("") +
					"</urlset>\n",
			});
			this.emitFile({
				type: "asset",
				fileName: "robots.txt",
				source: `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`,
			});
		},
	};
}

export default defineConfig({
	plugins: [
		preact(),
		searchIndex(),
		crawlerFiles(),
		// A static site: the build writes every page as a file. The pages of
		// the documentation are one page of the app with a path parameter, so
		// each is named here, by its Markdown file.
		pages({
			// For Cloudflare, which serves the files: those with a hash in
			// their names never change.
			headersFile: true,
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
