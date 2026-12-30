import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pages } from "@bartokjs/preact/vite";
import preact from "@preact/preset-vite";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";
import { FOLDERS, ORIGIN, pathOfFile } from "./src/doc-paths.ts";
import { markdownFiles } from "./src/markdown-files.ts";
import { buildSearchIndex } from "./src/search-index.ts";
import { buildHovers } from "./src/type-hovers.ts";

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

// The types that the site shows over the names of the docs' snippets, as a
// module of the server, which writes them into a page's HTML. They are
// asked of TypeScript when the module is first loaded, and are as old as
// that until Vite is started again.
function typeHovers(): Plugin {
	const id = "virtual:type-hovers";
	return {
		name: "website:type-hovers",
		resolveId(source) {
			return source === id ? `\0${id}` : undefined;
		},
		load(loaded) {
			if (loaded !== `\0${id}`) return undefined;
			const json = JSON.stringify(buildHovers());
			return {
				code: `export default JSON.parse(${JSON.stringify(json)});`,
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

// The documentation for a coding agent: every page as Markdown, at the
// page's path with `.md` after it, and the two indexes (`llms.txt`). They
// are written into the client's build, since prerendering writes pages
// alone. In development they are made for each request, so an edit to a
// Markdown file shows at once.
function markdown(): Plugin {
	return {
		name: "website:markdown",
		applyToEnvironment: (environment) => environment.name === "client",
		generateBundle() {
			for (const [path, source] of markdownFiles()) {
				this.emitFile({ type: "asset", fileName: path.slice(1), source });
			}
		},
		configureServer(server) {
			server.middlewares.use((request, response, next) => {
				const [path = ""] = (request.url ?? "").split("?");
				if (!path.endsWith(".md") && !path.endsWith("/llms.txt")) {
					next();
					return;
				}

				const source = markdownFiles().get(path);
				if (source === undefined) {
					next();
					return;
				}

				response.setHeader(
					"Content-Type",
					`${path.endsWith(".md") ? "text/markdown" : "text/plain"}; charset=utf-8`,
				);
				response.end(source);
			});
		},
	};
}

export default defineConfig({
	plugins: [
		preact(),
		searchIndex(),
		typeHovers(),
		crawlerFiles(),
		markdown(),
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
