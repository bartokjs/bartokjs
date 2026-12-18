// React on the server.
import { renderToReadableStream } from "react-dom/server";
import type { ServerRenderer } from "@bartokjs/pages/renderer";
import { within } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: ServerRenderer<Component> = {
	Boundary,
	// A stream, given when everything outside a `<Suspense>` has been
	// rendered: that is what the document's head is made of, and what
	// fails the page if it throws. What is inside one is sent when it is
	// there.
	render: (parts, reach, { stream }) =>
		stream === false
			? whole(within(reach, nest(parts)))
			: renderToReadableStream(within(reach, nest(parts)), { onError }),
};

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
// itself, and the server hears of it here. A reader that runs no scripts
// has the fallback there, and the rest of the page.
async function whole(
	page: Parameters<typeof renderToReadableStream>[0],
): Promise<ReadableStream<Uint8Array>> {
	const rendered = await renderToReadableStream(page, { onError });
	await rendered.allReady;
	return rendered;
}
