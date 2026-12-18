import { bartok, text } from "bartokjs";
import { createNodeListener, serve } from "bartokjs/node";
import { serveStatic } from "bartokjs/static";
import type { pages as reactPages } from "./routes.react.gen.ts";
import { release } from "./hold.ts";
import { shared } from "./shared.ts";

/**
 * The app's server, from the pages that were written for a renderer: what
 * vavite puts into Vite's development server, and built, a server that
 * listens by itself, on `PORT`, and sends the client's files too.
 */
export function server(pages: typeof reactPages) {
	const built = import.meta.env.COMMAND === "build";
	// For the tests: lets the loads that wait go on (`hold.ts`).
	const app = bartok()
		.get("/release", () => text(String(release())))
		.use(shared)
		.use(pages);
	const handler = built
		? bartok()
				.use(
					serveStatic(new URL("../client", import.meta.url), { prescan: true }),
				)
				.use(app)
				.createHandler()
		: app.createHandler();

	if (built) serve(handler, { port: Number(process.env.PORT ?? 3000) });

	return createNodeListener(handler);
}
