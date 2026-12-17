// Preact on the server.
import renderToString from "preact-render-to-string";
import type { ServerRenderer } from "../renderer.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: ServerRenderer<Component> = {
	Boundary,
	render: (parts) => renderToString(nest(parts)),
};
