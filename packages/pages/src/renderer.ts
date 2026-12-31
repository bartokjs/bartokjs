// What stands between the pages and a UI library: two small things, one
// for the server and one for the browser. Everything else (the routes, the
// loads, the payload, the document, the client) is the same whichever
// library renders.
import type { BaseContext } from "bartokjs";
import type { Forms } from "./form.ts";
import type { Markups } from "./markup.ts";
import type { Navigation } from "./navigation.ts";
import type { Part } from "./plan.ts";
import type { Refetch } from "./refetch.ts";

/**
 * The context of the request that a page is rendered for, on the server:
 * Bartok's context, as the page's hooks left it.
 */
export type RequestContext = BaseContext;

/**
 * State and functions that a page's components access through the
 * renderer's own hooks and links, rather than through their props.
 */
export interface Reach {
	/**
	 * The page's location, and navigation to another page. On the server,
	 * it has the page's location, and does not navigate.
	 */
	readonly navigation: Navigation;
	/**
	 * Results of submitted forms, and the way to submit a form. On the
	 * server, it has the result of the form that the request submitted, and
	 * does not submit anything.
	 */
	readonly forms: Forms;
	/**
	 * Refetching of the page's data: whether a refetch is in progress, the
	 * result of the last one, and the function that starts one. On the
	 * server, nothing is refetched.
	 */
	readonly refetch: Refetch;
	/**
	 * The path parameters of the page that is shown. In the browser, the
	 * parts of a page that is not on the screen yet have their own page's
	 * parameters in `Source.params()`.
	 */
	readonly params: Readonly<Record<string, string>>;
	/**
	 * The pattern of the route of the page that is shown, in Bartok's
	 * notation (`/links/{slug}`). In the browser, the parts of a page that is
	 * not on the screen yet have their own page's pattern in
	 * `Source.pattern()`.
	 */
	readonly pattern: string;
	/**
	 * The URL that the page that is shown was rendered for, without a
	 * fragment: a rewrite's target where a request was rewritten, and the
	 * URL that a build requested for a document that a static host sends
	 * elsewhere. The parameters and the pattern belong to it, and it is the
	 * same on the server and when the browser hydrates the page. In the
	 * browser, the parts of a page that is not on the screen yet have their
	 * own page's in `Source.rendered()`.
	 */
	readonly rendered: string;
	/**
	 * The `markup()` values of the page: what a `<Markup>` component renders
	 * a value with. On the server, it has the ID of each value that the
	 * document refers to. In the browser, it reads such a value's HTML from
	 * the element that the server rendered.
	 */
	readonly markups: Markups;
	/**
	 * The context of the request that the page is rendered for, on the
	 * server. In the browser, there is no request, and it is `undefined`. A
	 * component passes it to a query's `run()`, which sends the request from
	 * it on the server.
	 */
	readonly context?: RequestContext | undefined;
	/**
	 * The app's services, by their names: the request's on the server,
	 * which are created when this is first read, and the browser's in the
	 * browser. The renderer's `useServices()` returns them.
	 */
	readonly services: object;
}

/** A renderer's result on the server: the whole page, or a stream. */
export type Rendered = string | ReadableStream<Uint8Array>;

/**
 * Options for rendering a page for a request: the `renderOptions` of the
 * page's levels, with an inner level overriding an outer one. The page's
 * renderer receives them as they are, so a renderer can read options that
 * are not listed here.
 */
export interface RenderOptions {
	/**
	 * `false` for a page that must not be streamed. Such a page is sent in
	 * one piece, after all of it has been rendered. A client that runs no
	 * scripts, such as a crawler, should get such a page.
	 *
	 * With `false`, a renderer that would return a stream waits for the
	 * whole page, and renders it as for such a client. A stream that it
	 * returns anyway is read to its end before anything is sent.
	 */
	readonly stream?: boolean | undefined;
}

/**
 * Modules that the page runs in the browser to hydrate what was rendered,
 * usually the browser entry.
 */
export interface Scripts {
	/**
	 * Returns the modules' URLs, and makes the renderer responsible for
	 * running them. After this call, the document has no tags for them.
	 * Meant for a renderer that returns a stream, and that can run the
	 * modules when the stream's first part is in the browser, rather than
	 * the last, so that the first part is hydrated while the rest is on its
	 * way. The modules must not run before that first part has arrived in
	 * full.
	 *
	 * Unless `take()` is called, the document has a tag for each module
	 * after the rendered HTML, and the modules run when the whole page has
	 * arrived.
	 */
	take(): readonly string[];
	/**
	 * The nonce of the document's content security policy, when the request
	 * has one. A renderer puts it on every script and style that it writes
	 * itself: the tags of the modules that it took, and the inline scripts
	 * that a stream's later parts come with.
	 */
	readonly nonce?: string | undefined;
}

/** A UI library on the server. */
export interface ServerRenderer<Component = unknown> {
	/**
	 * Component that is shown for a failed level when the app has no
	 * boundary for it.
	 */
	readonly Boundary: Component;
	/**
	 * Renders the parts, each inside the one before it, into the content of
	 * the document's root element.
	 *
	 * If the renderer throws before it returns what it rendered, a level of
	 * the page fails. The pages report the error, and call `render()` again
	 * with a boundary in place of the page, and then of each layout from
	 * the inside out, until a call returns. So a renderer does not report
	 * that error itself. A renderer that returns a stream returns it once
	 * everything that can fail the page has been rendered, because the
	 * page's status is sent at that point.
	 *
	 * When the client disconnects before the stream ends, the stream is
	 * cancelled with a `DOMException` named `AbortError`.
	 *
	 * The page's data is in the document before the stream, so code that
	 * runs while the stream arrives has the data.
	 */
	render(
		parts: readonly Part<Component>[],
		reach: Reach,
		options: RenderOptions,
		scripts: Scripts,
	): Rendered | Promise<Rendered>;
}

/** The parts that a mounted root shows, and the changes to them. */
export interface Source<Component = unknown> {
	/**
	 * Returns the current parts. Returns the same list until the parts that
	 * are shown change.
	 */
	current(): readonly Part<Component>[];
	/** Calls `listener` after each change, until the returned function runs. */
	subscribe(listener: () => void): () => void;
	/**
	 * Returns the URL of the page that parts from `current()` belong to.
	 * The renderer's hooks pass it to `locationOf()`, so that a component
	 * has its own page's URL from its first render, before the navigation
	 * reports the page as shown.
	 */
	url(parts: readonly Part<Component>[]): string;
	/**
	 * Returns the path parameters of the page that parts from `current()`
	 * belong to. The renderer's hook returns them, so that a component has
	 * its own page's parameters from its first render.
	 */
	params(parts: readonly Part<Component>[]): Readonly<Record<string, string>>;
	/**
	 * Returns the pattern of the route of the page that parts from
	 * `current()` belong to. The renderer's hook returns it, so that a
	 * component has its own page's pattern from its first render. The result
	 * is an empty string when the browser's routes do not have the page, as
	 * for a document without a payload that the server sent for a failure.
	 */
	pattern(parts: readonly Part<Component>[]): string;
	/**
	 * Returns the URL that the page that parts from `current()` belong to
	 * was rendered for, without a fragment. The renderer's hook returns it
	 * beside the page's own URL, so that a component has it from its first
	 * render.
	 */
	rendered(parts: readonly Part<Component>[]): string;
	/**
	 * Called by the renderer when parts from `current()` are on the screen.
	 * The navigation then finishes, and the page is scrolled to its
	 * position.
	 */
	committed(parts: readonly Part<Component>[]): void;
	/**
	 * Called by the renderer when a part from `current()` threw while it was
	 * rendered, or something inside the part did, with the part's index in
	 * the list. The source then shows the boundary for the part, and
	 * notifies its listeners, before `failed()` returns.
	 *
	 * So a renderer catches the errors of each part separately. An error
	 * thrown inside a part belongs to that part, and not to the part around
	 * it.
	 */
	failed(
		parts: readonly Part<Component>[],
		index: number,
		error: unknown,
	): void;
}

/** A UI library in the browser. */
export interface BrowserRenderer<Component = unknown> {
	/**
	 * Component that is shown for a failed level when the app has no
	 * boundary for it.
	 */
	readonly Boundary: Component;
	/**
	 * Hydrates what the server rendered into the element, and renders what
	 * the source shows from then on. How the renderer follows the source is
	 * up to its library, such as rendering the element again or setting a
	 * store.
	 *
	 * @param rendered Whether the server rendered what the source shows
	 * into the element. For a client-rendered page, the server did not, the
	 * element is empty, and the page is rendered into it, with nothing to
	 * hydrate.
	 */
	mount(
		element: Element,
		source: Source<Component>,
		reach: Reach,
		rendered: boolean,
	): void;
}
