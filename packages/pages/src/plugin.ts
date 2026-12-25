// What a plugin of the pages has for the rendering of a document on the
// server, and for the browser. Its hooks and routes on the server are
// Bartok's own (a chain, a plugin), and need no type from here. It knows of
// no UI library: a component around the page is a part, as a level's is.
import type { Part } from "./plan.ts";

/**
 * Hooks for one document that the server renders, which a plugin's
 * `serverRender` function returns.
 */
export interface ServerRenderHooks<Component = unknown> {
	/**
	 * A component that is rendered around the whole page, with its props. It
	 * receives the page as its children. A plugin whose component needs
	 * something of the request, such as a cache that was created for it, puts
	 * it into the props.
	 */
	readonly wrap?: Part<Component> | undefined;
	/**
	 * Returns HTML for the document's head. Called once, after the renderer
	 * has rendered the page, or the part of a streamed page that is sent
	 * first. The HTML is written as it is, after the tags that the page's
	 * levels declare and after the page's style sheets. The browser does not
	 * change it when another page is shown.
	 *
	 * A script or a style in it needs the document's nonce, when there is one
	 * (`nonce` of `ServerRenderInfo`).
	 */
	head?(): string | undefined;
	/**
	 * Returns HTML to send before the next part of the page. Called before
	 * the page's HTML is sent, and for a streamed page, again before each
	 * later part. The HTML is written as it is: the first time before the root
	 * element, and after that inside it, between two parts of the page. A
	 * script that it has runs before the HTML after it is in the document.
	 *
	 * A page that is not streamed has one part, so the function is called once.
	 *
	 * A script or a style in it needs the document's nonce, when there is one
	 * (`nonce` of `ServerRenderInfo`).
	 */
	beforeFlush?(): string | undefined;
}

/** What a plugin's `serverRender` function is told about the document. */
export interface ServerRenderInfo {
	/**
	 * The nonce of the document's content security policy: the request
	 * context's `cspNonce`, when it has one. A content security policy with a
	 * nonce only allows the scripts and the styles that have it as their
	 * `nonce` attribute, so a plugin writes it on each `<script>` and
	 * `<style>` of its HTML. The value is base64, so it can be written into
	 * an attribute without escaping.
	 */
	readonly nonce?: string | undefined;
}

/**
 * A plugin's function for the documents that the server renders
 * (`serverRender` of the plugin's `api.bartokPages`). It is called once for
 * each document, with the request's context and with what the HTML of the
 * document needs (`ServerRenderInfo`), before the page is rendered. It is
 * not called for a page's data, or for a client-rendered page.
 *
 * The context has what the hooks before the page added. When one of those
 * hooks failed, the context only has what the hooks before it added.
 */
export type ServerRender<Ctx = any, Component = unknown> = (
	ctx: Ctx,
	info: ServerRenderInfo,
) =>
	| ServerRenderHooks<Component>
	| undefined
	| void
	| Promise<ServerRenderHooks<Component> | undefined | void>;

/**
 * A plugin's hooks for the browser (`clientHooks` of the plugin's
 * `api.bartokPages`). The browser's generated routes export every plugin's
 * hooks as `hooks`, and the browser entry gives them to `start()`.
 */
export interface ClientHooks<Component = unknown> {
	/**
	 * Called once, before the page is hydrated or rendered. A promise is
	 * awaited.
	 */
	beforeStart?(): void | Promise<void>;
	/**
	 * A component that is rendered around every page, with its props. It
	 * receives the page as its children. When the server renders a component
	 * around the page too (`wrap` of `serverRender`), the two must render the
	 * same HTML.
	 */
	readonly wrap?: Part<Component> | undefined;
	/**
	 * Called when a page is on the screen: the first page, and then the page
	 * of each navigation. It is not called when the page's data is refetched,
	 * or for a navigation to a fragment of the current page.
	 *
	 * @param url The page's URL.
	 */
	onNavigation?(url: URL): void;
}
