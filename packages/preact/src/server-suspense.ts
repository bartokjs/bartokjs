// Preact on the server, for an app with parts that wait: the `Suspense`,
// `lazy` and `use` of `preact/compat`. Every part is waited for, and the
// page is sent when all of it is there. `preactRenderer({ suspense: true })`
// names this in the place of `./server.ts`.
import { renderToStringAsync } from "preact-render-to-string";
import type { ServerRenderer } from "@bartokjs/pages/renderer";
import { within } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: ServerRenderer<Component> = {
	Boundary,
	// A part that waits is rendered again by the component above it, which
	// a page always has: so one with no `<Suspense>` around it is waited
	// for as well, here. In the browser it is an error.
	render: (parts, reach) => renderToStringAsync(within(reach, nest(parts))),
};
