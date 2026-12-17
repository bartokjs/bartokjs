import { fileURLToPath } from "node:url";
import preact, { type PreactPluginOptions } from "@preact/preset-vite";
import type { Plugin } from "vite";
import type { RakkasApi } from "../vite/routes.ts";

/**
 * Preact as a renderer of pages: Preact's own plugins for Vite, and the
 * two modules that the written routes import, given under the name
 * `"preact"`.
 */
export function preactRenderer(options?: PreactPluginOptions): Plugin[] {
	const api: RakkasApi = {
		renderer: {
			name: "preact",
			server: fileURLToPath(new URL("./server.ts", import.meta.url)),
			browser: fileURLToPath(new URL("./browser.ts", import.meta.url)),
		},
	};

	return [...preact(options), { name: "rakkas:preact", api: { rakkas: api } }];
}
