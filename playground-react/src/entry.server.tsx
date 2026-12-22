import { bartok } from "bartokjs";
import { createNodeListener, serve } from "bartokjs/node";
import { serveStatic } from "bartokjs/static";
import { pages } from "./routes.gen.ts";
import { shared } from "./shared.ts";

const built = import.meta.env.COMMAND === "build";

// The pages are the files of `src/routes`, written into `routes.gen.ts` by
// the plugins of `vite.config.ts`. They require what `shared` puts into the
// context, so it is used before them. Built, the server sends the files of the
// client's build itself, before the pages. In development Vite's dev server
// does.
const handler = built
	? bartok()
			.use(
				serveStatic(new URL("../client", import.meta.url), {
					prescan: true,
					// What Vite builds has its content in its name.
					headers: (file) =>
						file.path.includes("/_app/assets/")
							? { "cache-control": "public, max-age=31536000, immutable" }
							: undefined,
				}),
			)
			.use(shared)
			.use(pages)
			.createHandler()
	: bartok().use(shared).use(pages).createHandler();

// What vavite puts into Vite's dev server.
export default createNodeListener(handler);

// Built, it listens by itself.
if (built) {
	serve(handler, { port: 3001 });
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
