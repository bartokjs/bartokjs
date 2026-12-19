// What stands between the pages and a UI library: two small things, one
// for the server and one for the browser. Everything else (the routes, the
// loads, the payload, the document, the client) is the same whichever
// library renders.
import type { Forms } from "./form.ts";
import type { Navigation } from "./navigation.ts";
import type { Part } from "./plan.ts";
import type { Refetch } from "./refetch.ts";

/**
 * What the components of a page reach through the renderer's own hooks and
 * links, and not through their props.
 */
export interface Reach {
	/**
	 * Where the page is, and the way to another. On the server it says
	 * where the page is, and goes nowhere.
	 */
	readonly navigation: Navigation;
	/**
	 * What became of a form that was sent, and the way to send one. On the
	 * server it says what became of the request's own, and sends nothing.
	 */
	readonly forms: Forms;
	/**
	 * Asking for the page's data again: whether it is being asked for, what
	 * came the last time, and the way to ask. On the server nothing is
	 * asked.
	 */
	readonly refetch: Refetch;
}

/** What a renderer makes of a page on the server: all of it, or a stream. */
export type Rendered = string | ReadableStream<Uint8Array>;

/**
 * How a page is to be rendered for a request: what the page's levels say
 * as `renderOptions`, the inner over the outer. The page's renderer is
 * given it as it is, so a renderer may read more from it than is said
 * here.
 */
export interface RenderOptions {
	/**
	 * `false` for a page that may not be sent bit by bit: it is sent whole,
	 * when all of it has been rendered. What a reader that runs no scripts
	 * should have, a crawler for one.
	 *
	 * A renderer that would give a stream waits for all of the page then,
	 * and renders it as for such a reader. A stream that it gives all the
	 * same is read to its end before anything is sent.
	 */
	readonly stream?: boolean | undefined;
}

/**
 * The modules that the page runs in the browser, which take over what was
 * rendered: the entry of the browser, as a rule.
 */
export interface Scripts {
	/**
	 * Gives the modules' URLs, and has them be the renderer's to run: the
	 * document has no tag for them after this. For a renderer that gives a
	 * stream and can have them run when the first part of it is in the
	 * browser, and not when the last is, so that what is there is taken
	 * over while the rest is on its way. They must not run before that
	 * first part is all there.
	 *
	 * Unless it is called, the document has a tag for each after what was
	 * rendered, and they run when all of the page has come.
	 */
	take(): readonly string[];
}

/** A UI library on the server. */
export interface ServerRenderer<Component = unknown> {
	/** What is shown for a level that failed, where the app has no boundary. */
	readonly Boundary: Component;
	/**
	 * Renders the parts, each inside the one before it: what goes into the
	 * root element of the document.
	 *
	 * What throws before this gives what it rendered fails a level of the
	 * page: the pages report it and call this again, with a boundary in
	 * the place of the page, and then of each layout from the inside out,
	 * until it gives something. So a renderer says nothing of that error
	 * itself, and one that gives a stream gives it when what may fail the
	 * page has been rendered: the page's status is sent then.
	 *
	 * When the reader of the page leaves before the stream has ended, it is
	 * cancelled with a `DOMException` that is named `AbortError`.
	 *
	 * The data of the page is in the document before a stream, so what
	 * runs while the stream comes has it.
	 */
	render(
		parts: readonly Part<Component>[],
		reach: Reach,
		options: RenderOptions,
		scripts: Scripts,
	): Rendered | Promise<Rendered>;
}

/** What a mounted root shows, and when it is something else. */
export interface Source<Component = unknown> {
	/** The parts now. The same list until what is shown changes. */
	current(): readonly Part<Component>[];
	/** Calls the listener after each change, until what it returns is called. */
	subscribe(listener: () => void): () => void;
	/**
	 * The URL of the page that parts which `current()` gave are of. For the
	 * renderer's hooks, with `locationOf()`: a component is at the URL of
	 * its own page from its first render, which is before the navigation
	 * says that the page is shown.
	 */
	url(parts: readonly Part<Component>[]): string;
	/**
	 * To be called by the renderer when parts that `current()` gave are on
	 * the screen: a navigation is over then, and the page is scrolled to
	 * where it belongs.
	 */
	committed(parts: readonly Part<Component>[]): void;
	/**
	 * To be called by the renderer when a part that `current()` gave threw
	 * while it was rendered, or something inside the part did, with which
	 * part of the list it was. The source then shows the boundary that
	 * stands for the part, and tells its listeners, before this returns.
	 *
	 * So a renderer catches what each part throws by itself: what is thrown
	 * inside a part is that part's, and not the one's outside it.
	 */
	failed(
		parts: readonly Part<Component>[],
		index: number,
		error: unknown,
	): void;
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
	 * @param rendered Whether the server rendered what the source shows
	 * into the element. Where it did not (a page that is the browser's to
	 * render), the element is empty and the page is rendered into it:
	 * there is nothing to take over.
	 */
	mount(
		element: Element,
		source: Source<Component>,
		reach: Reach,
		rendered: boolean,
	): void;
}
