// Preact on the server.
import renderToString from "preact-render-to-string";
import type { ServerRenderer } from "../renderer.ts";
import { within } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: ServerRenderer<Component> = {
	Boundary,
	render: (parts, reach) => renderToString(within(reach, nest(parts))),
};
