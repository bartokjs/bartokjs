import { bartok } from "@bartokjs/bartok";
import { createNodeListener, serve } from "@bartokjs/bartok/node";
import viteDevServer from "vavite:vite-dev-server";
import { transformDocument } from "./lib/index.ts";
import { pages } from "./routes.gen.ts";

if (viteDevServer) {
	// Vite's own client goes into every page, and nothing else does.
	const server = viteDevServer;
	transformDocument((path, html) => server.transformIndexHtml(path, html));
}

// The pages are the files of `src/routes`, written into `routes.gen.ts` by
// the plugins of `vite.config.ts`.
const app = bartok().use(pages);

const handler = app.createHandler();

// What vavite puts into Vite's dev server.
export default createNodeListener(handler);

// Built, it listens by itself.
if (import.meta.env.COMMAND === "build") {
	serve(handler, { port: 3000 });
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
