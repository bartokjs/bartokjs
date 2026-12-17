import react, { type Options } from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import type { PagesApi } from "@bartokjs/pages/vite";

/**
 * React as a renderer of pages: React's own plugins for Vite, and the two
 * modules that the written routes import, given under the name `"react"`.
 *
 * The package is a part of what Vite builds for the server, and not left
 * for Node to import: it has to be the same core that the app's pages
 * are given.
 */
export function reactRenderer(options?: Options): Plugin[] {
	const api: PagesApi = {
		renderer: {
			name: "react",
			server: "@bartokjs/react/server",
			browser: "@bartokjs/react/browser",
			// What React's plugin needs in the browser before a component's
			// module is run, in development: a module of its own, which is
			// empty in a build.
			preamble: "@vitejs/plugin-react/preamble",
		},
	};

	return [
		...react(options),
		{
			name: "bartok-pages:react",
			api: { bartokPages: api },
			config: () => ({ ssr: { noExternal: ["@bartokjs/react"] } }),
		},
	];
}
