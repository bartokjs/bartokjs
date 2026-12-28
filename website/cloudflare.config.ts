import { defineConfig } from "cf/config";

// The site on Cloudflare: a Worker without code, whose static assets are the
// client's build (`cf deploy dist/client`). A page's file is at the page's
// path without `.html`, and a path without a file gets `404.html`.
export default defineConfig({
	worker: {
		name: "bartokjs-website",
		compatibilityDate: "2026-12-01",
		assets: {
			notFoundHandling: "404-page",
		},
		domains: ["bartokjs.dev"],
	},
});
