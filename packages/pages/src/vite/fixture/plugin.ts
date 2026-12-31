// What a plugin has for the fixture's pages beside pages: hooks for every
// level, a route, and a function for each document that the server renders.
// Its hooks and its services for the browser are in `plugin-browser.ts`. The generator is
// given them as a plugin names them in its `api.bartokPages`.
import { chain, plugin, text } from "bartokjs";
import { h, type ComponentChildren } from "preact";
import type { Component } from "@bartokjs/preact";
import type { CtxOf } from "../../index.ts";
import type { ServerRender } from "../../plugin.ts";
import type { shared } from "./shared.ts";

/**
 * Hooks before those of every level. They require what the app has before
 * its pages.
 */
export const hooks = chain<CtxOf<typeof shared>>().derive(
	"plugged",
	(ctx) => `plugged for ${ctx.tenant}`,
);

/**
 * The plugin's services for a request, made of what its hooks added to the
 * context.
 */
export const services = (ctx: CtxOf<typeof hooks>) => ({
	stamp: `stamped for ${ctx.tenant}`,
	// The app's own factory has one of this name too, and comes later.
	tenant: { name: "the plugin's" },
});

/** A route beside the pages. */
export const routes = plugin().get("/plugin/ping", () => text("pong"));

/**
 * Returns the plugin's function for a document, from the options that the
 * generated routes have. It only changes the document of a request with the
 * header `x-plugged`.
 */
export function render(options: {
	mark: string;
}): ServerRender<CtxOf<typeof hooks>, Component, ReturnType<typeof services>> {
	return (ctx, info) => {
		if (!ctx.request.headers.has("x-plugged")) return;
		let parts = 0;
		return {
			wrap: { component: Around, props: { mark: options.mark } },
			// With one of the request's services, which the plugin's own
			// factory made.
			head: () =>
				`<meta name="stamped" content="${info.services.stamp}">` +
				`<meta name="plugged" content="${ctx.plugged}">`,
			beforeFlush: () => `<!--part ${parts++}-->`,
		};
	};
}

function Around(props: { mark: string; children?: ComponentChildren }) {
	return h("div", { "data-mark": props.mark }, props.children);
}
