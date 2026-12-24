import { bartok } from "bartokjs";
import { createNodeListener, serve } from "bartokjs/node";
import { staticFiles } from "@bartokjs/pages/static";
import type { pages as reactPages } from "./routes.react.gen.ts";

/**
 * The app's server, from the pages that were written for a renderer. Built,
 * it listens by itself on `PORT` and sends the client's files too. In
 * development it is a listener that vavite puts into Vite's server.
 *
 * @param entry The address of the entry's module (`import.meta.url`).
 */
export function server(pages: typeof reactPages, entry: string) {
	if (import.meta.env.COMMAND !== "build") {
		return createNodeListener(bartok().use(pages).createHandler());
	}

	const handler = bartok()
		.use(staticFiles(new URL("../client", entry)))
		.use(pages)
		.createHandler();
	serve(handler, { port: Number(process.env.PORT ?? "3000") });
	return createNodeListener(handler);
}
