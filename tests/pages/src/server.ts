import { bartok } from "bartokjs";
import { createNodeListener } from "bartokjs/node";
import { serve } from "bartokjs/serve";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";
import type { pages as reactPages } from "./routes.react.gen.ts";

/**
 * The app's server, from the pages that were written for a renderer.
 *
 * - Built, a server that listens by itself, on `PORT`, and sends the
 *   client's files too.
 * - In development, a listener of Node that vavite puts into Vite's own
 *   server (its entries of the kind "handler").
 * - In development with `APP_PORT`, a server that listens by itself there,
 *   which Vite hands on to what it does not answer itself (vavite's entries
 *   of the kind "runnable-server"): the app is then asked through the
 *   server of the runtime that runs Vite, and not through Node's.
 *
 * Where it listens by itself it is the server of the runtime that runs it
 * (Node, Bun, Deno): `serve()` is chosen by the runtime, since `bartokjs`
 * is left outside what Vite makes (`vite.config.ts`).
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

	const port = built ? (process.env.PORT ?? "3000") : process.env.APP_PORT;
	let listening: ReturnType<typeof serve> | undefined;

	const running = {
		/** For vavite, where the app is put into Vite's server. */
		listener: createNodeListener(handler),
		/** Starts the server that listens by itself, unless it is there. */
		listen() {
			if (port !== undefined)
				listening ??= serve(handler, { port: Number(port) });
		},
		/** Ends it, before an edited one starts. */
		async close() {
			const server = listening;
			listening = undefined;
			await server?.close({ force: true });
		},
	};

	running.listen();
	return running;
}
