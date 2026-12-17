import type { VNode } from "preact";
import renderToString from "preact-render-to-string";

type Transform = (path: string, html: string) => string | Promise<string>;

let transform: Transform | undefined;

/**
 * Has every document go through a function before it is sent. It is for
 * development, where Vite's dev server puts its client into the page
 * (`transformIndexHtml`); the server entry calls it once.
 */
export function transformDocument(fn: Transform | undefined): void {
	transform = fn;
}

let entry: string | undefined;

/**
 * Names the module that the browser runs: every document then has a script
 * for it, after the page's data. Without one a page is what the server
 * rendered and nothing more.
 *
 * In development it is the source of the client entry, which Vite's dev
 * server gives. What it is once the app is built comes from the manifest
 * of the client's build, which nothing reads yet.
 */
export function clientEntry(src: string | undefined): void {
	entry = src;
}

/**
 * The document of a page: what was rendered, and the data it was rendered
 * with, as a block that does not run.
 *
 * There is no head to speak of, and no style sheet.
 *
 * @param data What `stringify` of devalue gave, which has no `<` in it.
 */
export async function renderDocument(
	path: string,
	element: VNode,
	data: string,
): Promise<string> {
	const page =
		`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">` +
		`<title>Rakkas App</title></head><body>` +
		`<div id="root">${renderToString(element)}</div>` +
		`<script id="rakkas-data" type="application/json">${data}</script>` +
		(entry === undefined
			? ""
			: `<script type="module" src="${escapeAttribute(entry)}"></script>`) +
		`</body></html>`;

	return transform ? transform(path, page) : page;
}

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}
