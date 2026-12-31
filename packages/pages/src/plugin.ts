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

/**
 * A factory of services for the server (`serverServices` of the routes
 * plugin's options, or of a plugin's `api.bartokPages`). It is called once
 * for a request, when the request's services are first read, with the
 * request's context, and returns an object with the services by their
 * names. A request that reads no service does not call it.
 *
 * The services are for the one request: every load function and before-load
 * function of the server has them in its argument, and a component has them
 * from the renderer's `useServices()` while the server renders the page.
 */
export type ServerServicesFactory<
	Ctx = any,
	Services extends object = object,
> = (ctx: Ctx) => Services;

/**
 * A factory of services for the browser (`clientServices` of the routes
 * plugin's options, or of a plugin's `api.bartokPages`). It is called once,
 * when the app starts in the browser, and returns an object with the
 * services by their names. They last as long as the document does.
 */
export type ClientServicesFactory<Services extends object = object> =
	() => Services;

/**
 * The services that several factories return together, in the factories'
 * order: a later factory's service replaces an earlier one's of the same
 * name. The generated routes name the services of each side with it.
 */
export type MergedServices<Made extends readonly object[]> =
	Made extends readonly [
		...infer Before extends readonly object[],
		infer Last extends object,
	]
		? Omit<MergedServices<Before>, keyof Last> & Last
		: {};

/**
 * The services that a function which runs on both sides has: the names
 * that both sides have, each with the type of either side's. A `load`, a
 * `beforeLoad`, and a component receive this type.
 */
export type SharedServices<Server, Client> = {
	[Name in keyof Server & keyof Client]: Server[Name] | Client[Name];
};

/**
 * What a plugin's `serverRender` function is told about the document.
 * `Services` is the type of the services that the plugin reads, such as
 * what its own `serverServices` factory returns.
 */
export interface ServerRenderInfo<Services extends object = object> {
	/**
	 * The nonce of the document's content security policy: the request
	 * context's `cspNonce`, when it has one. A content security policy with a
	 * nonce only allows the scripts and the styles that have it as their
	 * `nonce` attribute, so a plugin writes it on each `<script>` and
	 * `<style>` of its HTML. The value is base64, so it can be written into
	 * an attribute without escaping.
	 */
	readonly nonce?: string | undefined;
	/**
	 * The request's services: what the factories of `serverServices`
	 * returned, the app's and the plugins'. They are created when this is
	 * first read for the request.
	 */
	readonly services: Services;
}

/**
 * What a plugin's `beforeStart` hook is told, in the browser. `Services` is
 * the type of the services that the plugin reads, such as what its own
 * `clientServices` factory returns.
 */
export interface ClientStartInfo<Services extends object = object> {
	/**
	 * The browser's services: what the factories of `clientServices`
	 * returned, the app's and the plugins'.
	 */
	readonly services: Services;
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
export type ServerRender<
	Ctx = any,
	Component = unknown,
	Services extends object = object,
> = (
	ctx: Ctx,
	info: ServerRenderInfo<Services>,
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
export interface ClientHooks<
	Component = unknown,
	Services extends object = object,
> {
	/**
	 * Called once, before the page is hydrated or rendered, with the
	 * browser's services. A promise is awaited.
	 */
	beforeStart?(info: ClientStartInfo<Services>): void | Promise<void>;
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
