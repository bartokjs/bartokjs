// What stands between the pages and a UI library: two small things, one
// for the server and one for the browser. Everything else (the routes, the
// loads, the payload, the document, the client) is the same whichever
// library renders.
import type { Part } from "./plan.ts";

/** What a renderer makes of a page on the server: all of it, or a stream. */
export type Rendered = string | ReadableStream<Uint8Array>;

/** A UI library on the server. */
export interface ServerRenderer<Component = unknown> {
	/** What is shown for a level that failed, where the app has no boundary. */
	readonly Boundary: Component;
	/**
	 * Renders the parts, each inside the one before it: what goes into the
	 * root element of the document.
	 */
	render(parts: readonly Part<Component>[]): Rendered | Promise<Rendered>;
}

/** What a mounted root shows, and when it is something else. */
export interface Source<Component = unknown> {
	/** The parts now. The same list until what is shown changes. */
	current(): readonly Part<Component>[];
	/** Calls the listener after each change, until what it returns is called. */
	subscribe(listener: () => void): () => void;
}

/** A UI library in the browser. */
export interface BrowserRenderer<Component = unknown> {
	/** What is shown for a level that failed, where the app has no boundary. */
	readonly Boundary: Component;
	/**
	 * Takes over what the server rendered into the element, and renders
	 * what the source shows from then on. How it follows the source is its
	 * own business: an element rendered again, or a store that is set.
	 */
	mount(element: Element, source: Source<Component>): void;
}
