// Preact on the server.
import { renderToString } from "preact-render-to-string";
import type { ServerRenderer } from "@bartokjs/pages/renderer";
import { within } from "./context.ts";
import { Boundary, nest, type Component } from "./nest.ts";

export const renderer: ServerRenderer<Component> = {
	Boundary,
	render(parts, reach) {
		try {
			return renderToString(within(reach, nest(parts)));
		} catch (error) {
			// What Preact says of a part that waits names a function that
			// an app with pages never calls.
			if (
				error instanceof Error &&
				error.message.includes("renderToStringAsync")
			) {
				throw new Error(
					"A component suspended while the server rendered the page. Pass `suspense: true` to `pages()` from `@bartokjs/preact/vite` to wait for suspended components on the server",
					{ cause: error },
				);
			}

			throw error;
		}
	},
};
