import { escapeAttribute, type RenderedAssets } from "./assets.ts";
import type { RenderedHead } from "./head.ts";
import { BUILD_ID, BUILD_ID_NAME } from "./payload.ts";
import type { Rendered } from "./renderer.ts";

/**
 * Renders a page's document: the rendered HTML, the page's data in a
 * script that does not run, and the assets of the page's levels (styles
 * and preloads in the head, scripts at the end of the body).
 *
 * When the rendered HTML is a stream, the document is a stream too. The
 * part before the root element is sent first, and the rest when the stream
 * ends. The data then comes before the root element instead of after it,
 * for the code that hydrates the page while the rest is still arriving.
 * When the client disconnects, the renderer's stream is cancelled with an
 * `AbortError`.
 *
 * The head has the tags that the page's levels declare, followed by the
 * assets' tags.
 *
 * @param data The page's data, serialized by devalue's `stringify()`, which
 * has no `<` in it. Without data, the document has no data script, and the
 * browser requests the data. The build ID, which the data has, is then in a
 * `<meta>` tag.
 * @param early Whether the data comes before the root element. By default,
 * only for a stream. Also needed where something in the root element can
 * run before the document ends.
 */
export function renderDocument(
	root: Rendered,
	data: string | undefined,
	assets: RenderedAssets,
	head: RenderedHead,
	early: boolean = typeof root !== "string",
): Rendered {
	const build =
		data === undefined
			? `<meta name="${BUILD_ID_NAME}" content="${escapeAttribute(BUILD_ID)}">`
			: "";
	const top =
		`<!DOCTYPE html><html${head.html}><head>${head.tags}${build}${assets.head}` +
		`</head><body${head.body}>`;
	const block =
		data === undefined
			? ""
			: `<script id="bartok-pages-data" type="application/json">${data}</script>`;
	const bottom = `${assets.scripts}</body></html>`;

	const before = early
		? `${top}${block}<div id="root">`
		: `${top}<div id="root">`;
	// All there at once: what is to be seen comes first.
	const after = early ? `</div>${bottom}` : `</div>${block}${bottom}`;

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
