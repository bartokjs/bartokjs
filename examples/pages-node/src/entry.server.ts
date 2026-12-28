import { bartok } from "bartokjs";
import { csrf } from "bartokjs/csrf";
import { createNodeListener, serve } from "bartokjs/node";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const built = import.meta.env.COMMAND === "build";

// The pages are the files in `src/routes`. The plugin in `vite.config.ts`
// generates `routes.gen.ts` from them.
//
// The built server serves the client build's files itself, the prerendered
// home page among them. In development, Vite's server does that.
//
// `csrf()` rejects a request that another site made the visitor's browser
// send. A form on another site could otherwise be submitted to a server
// form of this app.
const handler = built
	? bartok()
			.use(csrf())
			.use(staticFiles(new URL("../client", import.meta.url)))
			.use(pages)
			.createHandler()
	: bartok().use(csrf()).use(pages).createHandler();

// vavite puts this listener into Vite's development server.
export default createNodeListener(handler);

// The built server listens by itself, on `PORT` or on 3000.
if (built) {
	serve(handler);
}

// An edit replaces this module without restarting Vite's server.
if (import.meta.hot) {
	import.meta.hot.accept();
}
