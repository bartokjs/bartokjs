import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		react(),
		// The home page is the same for every visitor, so the build writes
		// it as a file. The build starts the built server and requests the
		// page from it.
		pages({ prerender: ["/"] }),
		// Runs `src/entry.server.ts` inside Vite's development server.
		vavite(),
	],
});
