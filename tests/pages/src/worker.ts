import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./app.ts";
import type { pages as reactPages } from "./routes.react.gen.ts";

/**
 * The app as a Cloudflare Worker, from the pages that were written for a
 * renderer. The client's files are the worker's static assets, which are
 * asked before it.
 */
export function worker(pages: typeof reactPages) {
	return { fetch: createCloudflareHandler(app(pages).createHandler()) };
}
