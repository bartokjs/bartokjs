import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pages } from "@bartokjs/preact/vite";
import preact from "@preact/preset-vite";
import { vavite } from "vavite";
import { defineConfig } from "vite";
import { FOLDERS, pathOfFile } from "./src/doc-paths.ts";

const repository = fileURLToPath(new URL("..", import.meta.url));

// The site's path of every Markdown file in the folders of documentation.
function docPaths(): string[] {
	return FOLDERS.flatMap(({ folder }) =>
		globSync(`${folder}/**/*.md`, { cwd: repository }),
	)
		.map((file) => pathOfFile(file.replaceAll("\\", "/")))
		.filter((path) => path !== undefined);
}

export default defineConfig({
	plugins: [
		preact(),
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
