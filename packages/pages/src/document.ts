import { escapeAttribute, type RenderedAssets } from "./assets.ts";
import type { RenderedHead } from "./head.ts";
import { BUILD_ID, BUILD_ID_NAME, NONCE_PROPERTY } from "./payload.ts";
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
 * @param nonce The nonce of the document's content security policy. The
 * head then has a `<meta property="csp-nonce">` with it, which is where
 * the browser's head and Vite's client read it. The tags of `assets` and
 * `head` have it already, and the data needs none: a script of a type that
 * does not run is not held to a policy.
 * @param early Whether the data comes before the root element. By default,
 * only for a stream. Also needed where something in the root element can
 * run before the document ends.
 * @param beforeFlush Returns HTML to write before the page's HTML, and for a
 * stream, again before each later part (`beforeFlush` of a plugin's
 * `serverRender`). A part is what the renderer's stream gives at one time,
 * however many chunks it comes in: a chunk can end in the middle of a tag,
 * and a part does not.
 * @param late Returns HTML to write after the root element, called when the
 * page has been rendered in full: for a stream, when the stream has ended.
 */
export function renderDocument(
	root: Rendered,
	data: string | undefined,
	assets: RenderedAssets,
	head: RenderedHead,
	nonce?: string,
	early: boolean = typeof root !== "string",
	beforeFlush?: () => string,
	late?: () => string,
): Rendered {
	const build =
		data === undefined
			? `<meta name="${BUILD_ID_NAME}" content="${escapeAttribute(BUILD_ID)}">`
			: "";
	// By Vite's name: its client puts the nonce on the styles that it adds,
	// and what a build preloads for a dynamic import has it too.
	const said =
		nonce === undefined
			? ""
			: `<meta property="${NONCE_PROPERTY}" nonce="${escapeAttribute(nonce)}">`;
	const top =
		`<!DOCTYPE html><html${head.html}><head>${head.tags}${said}${build}${assets.head}` +
		`</head><body${head.body}>`;
	const block =
		data === undefined
			? ""
			: `<script id="bartok-pages-data" type="application/json">${data}</script>`;
	const bottom = `${assets.scripts}</body></html>`;

	const before = early ? `${top}${block}` : top;
	const open = `<div id="root">`;
	// All there at once: what is to be seen comes first.
	const after = () => `</div>${early ? "" : block}${late?.() ?? ""}${bottom}`;

	if (typeof root === "string") {
		return before + (beforeFlush?.() ?? "") + open + root + after();
	}

	const encoder = new TextEncoder();
	const reader = root.getReader();
	// With a reason of its own, whatever the adapter gave: it is how a
	// renderer tells a reader that left from something that went wrong.
	const cancel = () =>
		reader.cancel(
			new DOMException("The reader of the page left", "AbortError"),
		);

	if (!beforeFlush) {
		return new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode(before + open));
			},
			async pull(controller) {
				const { done, value } = await reader.read();
				if (done) {
					controller.enqueue(encoder.encode(after()));
					controller.close();
				} else {
					controller.enqueue(value);
				}
			},
			cancel,
		});
	}

	// Something is written between the parts of the page. A chunk of the
	// renderer's stream is no place for that: React cuts what it writes at
	// one time into chunks of a fixed size, in the middle of a tag as
	// anywhere else. What a renderer writes at one time it gives without
	// waiting, so the chunks that are there before a timer fires are a part,
	// which ends where the renderer ended it. Two parts that came close
	// together may be read as one, which is as good: what is written before
	// them is asked for after both were made.
	type Read = Awaited<ReturnType<typeof reader.read>>;
	let next: Promise<Read> | undefined;
	let opened = false;
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(encoder.encode(before));
		},
		async pull(controller) {
			next ??= reader.read();
			let read = await next;
			const part: Uint8Array[] = [];
			while (!read.done) {
				part.push(read.value);
				const following = reader.read();
				next = following;
				const more = await new Promise<Read | undefined>((resolve, reject) => {
					const timer = setTimeout(resolve, 0);
					following.then((read) => {
						clearTimeout(timer);
						resolve(read);
					}, reject);
				});
				if (!more) break;
				read = more;
			}

			let said = "";
			if (part.length > 0 || !opened) {
				said = beforeFlush();
				if (!opened) said += open;
				opened = true;
			}

			if (said) controller.enqueue(encoder.encode(said));
			for (const chunk of part) controller.enqueue(chunk);
			if (read.done) {
				controller.enqueue(encoder.encode(after()));
				controller.close();
			}
		},
		cancel,
	});
}
