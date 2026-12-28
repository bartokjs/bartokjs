import { bartok } from "bartokjs";
import { createNodeListener, serve } from "bartokjs/node";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const built = import.meta.env.COMMAND === "build";

// The build starts this server and writes every page as a file, so nothing
// runs it afterwards but `pnpm start`, to look at what was built: it sends
// those files itself, before the pages. In development Vite's server sends
// the client's files.
const handler = built
	? bartok()
			.use(staticFiles(new URL("../client", import.meta.url)))
			.use(pages)
			.createHandler()
	: bartok().use(pages).createHandler();

// What vavite puts into Vite's development server.
export default createNodeListener(handler);

if (built) {
	serve(handler);
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
