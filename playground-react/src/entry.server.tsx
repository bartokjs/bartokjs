import { bartok } from "@bartokjs/bartok";
import { createNodeListener, serve } from "@bartokjs/bartok/node";
import { serveStatic } from "@bartokjs/bartok/static";
import { pages } from "./routes.gen.ts";

const built = import.meta.env.COMMAND === "build";

// The pages are the files of `src/routes`, written into `routes.gen.ts` by
// the plugins of `vite.config.ts`. Built, the server sends the files of the
// client's build itself, before the pages. In development Vite's dev server
// does.
const handler = built
	? bartok()
			.use(
				serveStatic(new URL("../client", import.meta.url), {
					prescan: true,
					// What Vite builds has its content in its name.
					headers: (file) =>
						file.path.includes("/assets/")
							? { "cache-control": "public, max-age=31536000, immutable" }
							: undefined,
				}),
			)
			.use(pages)
			.createHandler()
	: bartok().use(pages).createHandler();

// What vavite puts into Vite's dev server.
export default createNodeListener(handler);

// Built, it listens by itself.
if (built) {
	serve(handler, { port: 3001 });
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
