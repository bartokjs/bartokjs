// What stands between the pages and a UI library: two small things, one
// for the server and one for the browser. Everything else (the routes, the
// loads, the payload, the document, the client) is the same whichever
// library renders.
import type { Navigation } from "./navigation.ts";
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
	 *
	 * @param navigation What the components reach through the renderer's
	 * own hooks and links. On the server it says where the page is, and
	 * goes nowhere.
	 */
	render(
		parts: readonly Part<Component>[],
		navigation: Navigation,
	): Rendered | Promise<Rendered>;
}

/** What a mounted root shows, and when it is something else. */
export interface Source<Component = unknown> {
	/** The parts now. The same list until what is shown changes. */
	current(): readonly Part<Component>[];
	/** Calls the listener after each change, until what it returns is called. */
	subscribe(listener: () => void): () => void;
	/**
	 * To be called by the renderer when parts that `current()` gave are on
	 * the screen: a navigation is over then, and the page is scrolled to
	 * where it belongs.
	 */
	committed(parts: readonly Part<Component>[]): void;
}

/** A UI library in the browser. */
export interface BrowserRenderer<Component = unknown> {
	/** What is shown for a level that failed, where the app has no boundary. */
	readonly Boundary: Component;
	/**
	 * Takes over what the server rendered into the element, and renders
	 * what the source shows from then on. How it follows the source is its
	 * own business: an element rendered again, or a store that is set.
	 *
	 * @param navigation What the components reach through the renderer's
	 * own hooks and links.
	 */
	mount(
		element: Element,
		source: Source<Component>,
		navigation: Navigation,
	): void;
}
