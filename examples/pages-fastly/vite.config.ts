import fs from "node:fs";
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fastly } from "vite-plugin-fastly";

export default defineConfig(({ command }) => {
	// `fastly.toml` names this file as the KV Store of Fastly's local
	// server, which doesn't start without it. In development the store is
	// empty: Vite serves the client's files.
	if (command === "serve") {
		fs.mkdirSync("static-publisher", { recursive: true });
		fs.writeFileSync("static-publisher/kvstore.json", "{}");
	}

	return {
		environments: {
			ssr: {
				build: { rolldownOptions: { input: "src/entry.fastly.ts" } },
				// Fastly's local server gives a request 128 MB of memory. In
				// development, these two settings keep React under that
				// limit: `process.env.NODE_ENV` is replaced, so only one of
				// React's two builds is loaded, and the dependencies are
				// pre-bundled into minified files.
				keepProcessEnv: false,
				optimizeDeps: {
					rolldownOptions: { output: { minify: true } },
				},
			},
		},
		plugins: [
			react(),
			// Runs the service in Fastly's local server during development,
			// and compiles it to `dist/server/app.wasm` in a build. It comes
			// before `pages()`, so the service is compiled before the build
			// prerenders.
			fastly(),
			pages({
				// The home page is the same for every visitor, so the build
				// writes it as a file. The build requests the page from the
				// compiled service in Fastly's local server. The service
				// reads its files from the KV Store, so they're published
				// first.
				prerender: {
					paths: ["/"],
					command:
						"compute-js-static-publish publish-content --local && " +
						"fastly compute serve --file dist/server/app.wasm --addr 127.0.0.1:4173",
					url: "http://127.0.0.1:4173",
				},
			}),
		],
	};
});
