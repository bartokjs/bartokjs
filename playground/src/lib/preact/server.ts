// Preact on the server.
import renderToString from "preact-render-to-string";
import type { ServerRenderer } from "../renderer.ts";
import { withNavigation } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: ServerRenderer<Component> = {
	Boundary,
	render: (parts, navigation) =>
		renderToString(withNavigation(navigation, nest(parts))),
};
