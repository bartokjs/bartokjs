import preact from "@preact/preset-vite";
import { vavite } from "vavite";
import { defineConfig } from "vite";

export default defineConfig({
	appType: "custom",
	environments: {
		client: {
			build: {
				manifest: true,
				outDir: "dist/client",
				rolldownOptions: {
					input: {
						"entry.client": "/src/entry.client.tsx",
					},
				},
			},
		},
		ssr: {
			build: {
				outDir: "dist/server",
			},
		},
	},

	plugins: [preact(), vavite()],
});
