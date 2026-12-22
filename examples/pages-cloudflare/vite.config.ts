import { pages } from "@bartokjs/react/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		react(),
		pages({
			// The home page is the same for every visitor, so the build
			// writes it as a file. `vite preview` runs the built worker in
			// workerd, and the build requests the page from it.
			prerender: {
				paths: ["/"],
				command: "vite preview --port 4173 --strictPort",
				url: "http://localhost:4173",
			},
			// Cloudflare serves the client build's files, and it reads their
			// headers from a `_headers` file.
			headersFile: true,
		}),
		cloudflare({
			// The worker's configuration. A `cloudflare.config.ts` can hold
			// it instead.
			config: (loaded) => ({
				...loaded,
				worker: {
					...loaded.worker,
					name: "bartok-pages-example",
					entrypoint: "src/entry.worker.ts",
					compatibilityDate: "2026-12-01",
				},
			}),
		}),
	],
});
