import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		react(),
		// A single-page app: `index.html` is the document of every page, and
		// the build is a folder of files, with no server.
		pages({ spa: true }),
	],
});
