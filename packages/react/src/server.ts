// React on the server.
import { renderToReadableStream } from "react-dom/server";
import type {
	RenderOptions as PagesRenderOptions,
	ServerRenderer,
} from "@bartokjs/pages/renderer";
import { within } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

/**
 * Options for rendering a page for a request, which a page or a layout exports
 * as `renderOptions`. Has the options of Bartok Pages, and the options that
 * this renderer reads.
 */
export interface RenderOptions extends PagesRenderOptions {
	/**
	 * Fails the whole page as a server error when a part inside a `<Suspense>`
	 * throws, as an error outside every `<Suspense>` does. Only applies to a
	 * page that is not streamed (`stream: false`). No client then gets the
	 * fallback in that part's place.
	 *
	 * Without this option, such a page handles the error as a stream does: the
	 * fallback is sent in that place, the server logs the error, and React
	 * renders the part in the browser. A client that runs no scripts gets the
	 * fallback.
	 *
	 * Does not apply to a streamed page, whose response has already started
	 * when its parts inside a `<Suspense>` are rendered.
	 */
	readonly failOnSuspenseError?: boolean | undefined;
}

export const renderer: ServerRenderer<Component> = {
	Boundary,
	// A stream, given when everything outside a `<Suspense>` has been
	// rendered: that is what fails the page if it throws. What is inside
	// one is sent when it is there.
	//
	// The page's scripts are React's to write then, after what is outside
	// every `<Suspense>`: that much is taken over in the browser while the
	// rest is on its way.
	//
	// And the nonce of the document's policy is React's to write on them,
	// and on the scripts of its own that put a part into its place.
	render: (parts, reach, options: RenderOptions, scripts) =>
		options.stream === false
			? whole(
					within(reach, nest(parts)),
					scripts.nonce,
					options.failOnSuspenseError === true,
				)
			: begin(
					within(reach, nest(parts)),
					{ bootstrapModules: [...scripts.take()], nonce: scripts.nonce },
					onError,
				),
};

// React's stream, given when what is outside every `<Suspense>` has been
// rendered.
//
// What throws there fails the render, and React says it to `onError` first
// all the same. It is not said here: who is told of the failure says it,
// and the pages render again then, with a boundary in the place of what
// failed, which may throw the same once more. So what React says is kept
// until it is known whether the render failed, and with what.
async function begin(
	page: Parameters<typeof renderToReadableStream>[0],
	options: { bootstrapModules?: string[]; nonce: string | undefined },
	say: (error: unknown) => void,
): Promise<Awaited<ReturnType<typeof renderToReadableStream>>> {
	let kept: unknown[] | undefined = [];
	try {
		const stream = await renderToReadableStream(page, {
			...options,
			onError(error) {
				if (kept) kept.push(error);
				else say(error);
			},
		});
		for (const error of kept) say(error);
		kept = undefined;
		return stream;
	} catch (thrown) {
		for (const error of kept!) if (error !== thrown) say(error);
		kept = undefined;
		throw thrown;
	}
}

// What went wrong after the stream was given: React sends what the browser
// needs to render that part itself, and this is where the server hears of
// it. A reader that left is not something that went wrong, and React says
// it of every part that was still waiting.
function onError(error: unknown): void {
	if (error instanceof DOMException && error.name === "AbortError") return;
	console.error(error);
}

// For a page that may not be sent bit by bit: given when all of it has
// been rendered, so that nothing in it waits and no script moves anything
// into its place.
//
// What goes wrong inside a `<Suspense>` is as it is in a stream: the
// fallback is sent in that place, for the browser to render the part
// itself, and the server hears of it here. Unless the page is to fail of
// it: then the first of them is thrown, for who is told of the failure to
// say, and the others are said here.
async function whole(
	page: Parameters<typeof renderToReadableStream>[0],
	nonce: string | undefined,
	fail: boolean,
): Promise<ReadableStream<Uint8Array>> {
	let failed: { error: unknown } | undefined;
	const rendered = await begin(page, { nonce }, (error) => {
		if (fail && !failed) failed = { error };
		else onError(error);
	});
	await rendered.allReady;
	if (failed) {
		void rendered.cancel();
		throw failed.error;
	}

	return rendered;
}
