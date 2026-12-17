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
	render: (parts, reach) =>
		renderToReadableStream(within(reach, nest(parts)), { onError }),
};

// What went wrong after the stream was given: React sends what the browser
// needs to render that part itself, and this is where the server hears of
// it. A reader that left is not something that went wrong, and React says
// it of every part that was still waiting.
function onError(error: unknown): void {
	if (error instanceof DOMException && error.name === "AbortError") return;
	console.error(error);
}
