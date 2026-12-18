import { bartok } from "bartokjs";
import { createNodeListener } from "bartokjs/node";
import { serve } from "bartokjs/serve";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";
import type { pages as reactPages } from "./routes.react.gen.ts";

/**
 * The app's server, from the pages that were written for a renderer: what
 * vavite puts into Vite's development server, and built, a server that
 * listens by itself, on `PORT`, and sends the client's files too. Built, it
 * is the server of the runtime that runs it (Node, Bun, Deno): `serve()` is
 * chosen by the runtime when the program starts, since the build leaves
 * `bartokjs` outside (`vite.config.ts`).
 */
export function server(pages: typeof reactPages) {
	const built = import.meta.env.COMMAND === "build";
	const handler = built
		? bartok()
				.use(
					serveStatic(new URL("../client", import.meta.url), { prescan: true }),
				)
				.use(app(pages))
				.createHandler()
		: app(pages).createHandler();

	if (built) serve(handler, { port: Number(process.env.PORT ?? 3000) });

	return createNodeListener(handler);
}
