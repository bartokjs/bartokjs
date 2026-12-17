import { bartok } from "bartokjs";
import { createNodeListener, serve } from "bartokjs/node";
import { serveStatic } from "bartokjs/static";
import type { PagesOptions } from "@bartokjs/pages";
import { pages } from "./routes.gen.ts";

const built = import.meta.env.COMMAND === "build";

// A page is sent whole to a reader that says it is a crawler, which may
// run no scripts: all of it rendered, nothing of it a fallback. An app
// that is more than a playground asks a library that knows them (isbot).
const options: PagesOptions = {
	stream: (ctx) =>
		!/bot|crawl|spider/i.test(ctx.request.headers.get("user-agent") ?? ""),
};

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
			.use(pages(options))
			.createHandler()
	: bartok().use(pages(options)).createHandler();

// What vavite puts into Vite's dev server.
export default createNodeListener(handler);

// Built, it listens by itself.
if (built) {
	serve(handler, { port: 3001 });
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
