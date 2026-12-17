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

/**
 * The document of a page: what was rendered, and the data it was rendered
 * with, as a block that does not run.
 *
 * There is no head to speak of and nothing of the client yet: no script
 * and no style sheet.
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
		`</body></html>`;

	return transform ? transform(path, page) : page;
}
