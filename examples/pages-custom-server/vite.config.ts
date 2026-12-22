import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		react(),
		// The home page is the same for every visitor, so the build writes
		// it as a file. The build starts the built server with this command
		// and requests the page from it.
		pages({
			prerender: { paths: ["/"], command: "bun dist/server/entry.server.js" },
		}),
		// `src/entry.server.ts` starts a server of its own, on port 3000.
		// vavite runs the entry, and Vite's development server passes the
		// requests that it doesn't handle itself on to that server.
		vavite({
			entries: [
				{
					entry: "/src/entry.server.ts",
					type: "runnable-server",
					proxyOptions: { target: "http://localhost:3000" },
				},
			],
		}),
	],
});
