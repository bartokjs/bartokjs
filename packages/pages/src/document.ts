import type { RenderedAssets } from "./assets.ts";
import type { RenderedHead } from "./head.ts";
import type { Rendered } from "./renderer.ts";

/**
 * The document of a page: what was rendered, the data it was rendered
 * with, as a block that does not run, and what the page's levels need
 * (styles and modules to fetch early in the head, scripts at the end).
 *
 * What was rendered may be a stream. Then the document is one too: what
 * comes before the root is sent first, and the rest when the stream ends.
 * When its reader leaves, the renderer's stream is cancelled with an
 * `AbortError`.
 *
 * The head has what the page's components said of it, and after that
 * what the assets need.
 *
 * @param data What `stringify` of devalue gave, which has no `<` in it.
 */
export function renderDocument(
	root: Rendered,
	data: string,
	assets: RenderedAssets,
	head: RenderedHead,
): Rendered {
	const before =
		`<!DOCTYPE html><html${head.html}><head>${head.tags}${assets.head}` +
		`</head><body${head.body}><div id="root">`;
	const after =
		`</div>` +
		`<script id="bartok-pages-data" type="application/json">${data}</script>` +
		`${assets.scripts}</body></html>`;

	if (typeof root === "string") return before + root + after;

	const encoder = new TextEncoder();
	const reader = root.getReader();
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(encoder.encode(before));
		},
		async pull(controller) {
			const { done, value } = await reader.read();
			if (done) {
				controller.enqueue(encoder.encode(after));
				controller.close();
			} else {
				controller.enqueue(value);
			}
		},
		cancel() {
			// With a reason of its own, whatever the adapter gave: it is how
			// a renderer tells a reader that left from something that went
			// wrong.
			return reader.cancel(
				new DOMException("The reader of the page left", "AbortError"),
			);
		},
	});
}
