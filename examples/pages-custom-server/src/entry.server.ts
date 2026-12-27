import { bartok } from "bartokjs";
import { serve } from "bartokjs/bun";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const built = import.meta.env.COMMAND === "build";

// The pages are the files in `src/routes`. The plugin in `vite.config.ts`
// generates `routes.gen.ts` from them.
//
// The built server serves the client build's files itself, the prerendered
// home page among them. In development, Vite's server does that.
const handler = built
	? bartok()
			.use(staticFiles(new URL("../client", import.meta.url)))
			.use(pages)
			.createHandler()
	: bartok().use(pages).createHandler();

// In development, an edit runs this module again, and not every edit calls
// the module's `dispose` first. So the module itself closes the server
// that its last run started: `import.meta.hot.data` outlives the module.
const last = import.meta.hot?.data.server as
	| ReturnType<typeof serve>
	| undefined;
await last?.close({ force: true });

// The app's own server, on `PORT` or on 3000: Bun's server, also in
// development.
const server = serve(handler);

if (import.meta.hot) {
	import.meta.hot.data.server = server;
	// Vite replaces this module after an edit, and keeps its own server.
	import.meta.hot.accept();
}
