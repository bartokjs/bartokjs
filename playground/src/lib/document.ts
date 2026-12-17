import type { VNode } from "preact";
import renderToString from "preact-render-to-string";
import type { RenderedAssets } from "./assets.ts";

/**
 * The document of a page: what was rendered, the data it was rendered
 * with, as a block that does not run, and what the page's levels need
 * (styles and modules to fetch early in the head, scripts at the end).
 *
 * There is no head to speak of beside that: a fixed title.
 *
 * @param data What `stringify` of devalue gave, which has no `<` in it.
 */
export function renderDocument(
	element: VNode,
	data: string,
	assets: RenderedAssets,
): string {
	return (
		`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">` +
		`<title>Rakkas App</title>${assets.head}</head><body>` +
		`<div id="root">${renderToString(element)}</div>` +
		`<script id="rakkas-data" type="application/json">${data}</script>` +
		`${assets.scripts}</body></html>`
	);
}
