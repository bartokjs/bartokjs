import { fileURLToPath } from "node:url";
import type { PagesApi } from "@bartokjs/pages/vite";
import { pages } from "@bartokjs/preact/vite";
import preact from "@preact/preset-vite";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";
import { renderMarkdown } from "./src/markdown.ts";

// The two packages as they are written, not as they were last built, so
// that a change in one shows here at once: `paths` in tsconfig.json says
// the same to the type checker. Their plugins, above, are the exception:
// this file is read before anything here applies, so they are what was
// built (`pnpm build`, or `pnpm dev` at the root).
const sources: [name: string, file: string][] = [
	["@bartokjs/pages/client", "pages/src/entry-client.ts"],
	["@bartokjs/pages/renderer", "pages/src/entry-renderer.ts"],
	["@bartokjs/pages/static", "pages/src/static.ts"],
	["@bartokjs/pages", "pages/src/index.ts"],
	["@bartokjs/preact/server", "preact/src/server.ts"],
	["@bartokjs/preact/server-suspense", "preact/src/server-suspense.ts"],
	["@bartokjs/preact/browser-suspense", "preact/src/browser-suspense.ts"],
	["@bartokjs/preact/browser", "preact/src/browser.ts"],
	["@bartokjs/preact", "preact/src/index.ts"],
];

// A page that is a Markdown file (`notes.page.md`): a module with a
// `serverLoad` that returns the file's HTML as a `markup()` value, a `head`
// with the title of the front matter, and a component that shows the HTML.
// The pages' plugins take `serverLoad` out of the browser's copy, and the
// HTML with it. They generate the routes before this plugin compiles a
// file, so `levelExports` reports what the module exports.
const markdownPages: Plugin = {
	name: "playground:markdown-pages",
	enforce: "pre",
	api: {
		bartokPages: {
			levelExports(file) {
				if (file.endsWith(".md")) return ["serverLoad", "head"];
			},
		} satisfies PagesApi,
	},
	transform(source, id) {
		// With a query it is something else made of the file (`?raw`),
		// unless the query only says which version it is.
		const [file, query = ""] = id.split("?");
		if (!file!.endsWith(".page.md") || !/^(?:[vt]=[^&]*&?)*$/.test(query)) {
			return;
		}

		const { html, title } = renderMarkdown(source);
		return {
			code: [
				`import { markup } from "@bartokjs/pages";`,
				`import { Markup } from "@bartokjs/preact";`,
				`import { h } from "preact";`,
				`const html = ${JSON.stringify(html)};`,
				`export function serverLoad() {`,
				`	return { body: markup(html) };`,
				`}`,
				`export const head = { title: ${JSON.stringify(`${title ?? "Untitled"} | Rakkas demo`)} };`,
				`export default function MarkdownPage(props) {`,
				`	return h("main", null, h(Markup, { value: props.body }));`,
				`}`,
			].join("\n"),
			map: null,
			moduleType: "js",
		};
	},
};

export default defineConfig({
	resolve: {
		alias: sources.map(([name, file]) => ({
			find: new RegExp(`^${name}$`),
			replacement: fileURLToPath(
				new URL(`../../packages/${file}`, import.meta.url),
			),
		})),
	},

	// Preact's own preset, the pages of `src/routes` rendered with Preact
	// (written into `src/routes.gen.ts` and `src/routes.client.gen.ts`), and
	// vavite, which runs the server's entry inside Vite's server. One of the
	// pages has parts that wait (`src/routes/lazy`), which the server is told
	// to wait for.
	plugins: [markdownPages, preact(), pages({ suspense: true }), vavite()],
});
