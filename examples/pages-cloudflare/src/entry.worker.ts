import { bartok } from "bartokjs";
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { csrf } from "bartokjs/csrf";
import { pages } from "./routes.gen.ts";

// The pages are the files in `src/routes`. The plugin in `vite.config.ts`
// generates `routes.gen.ts` from them.
//
// `csrf()` rejects a request that another site made the visitor's browser
// send. A form on another site could otherwise be submitted to a server
// form of this app.
const app = bartok().use(csrf()).use(pages);

export default {
	fetch: createCloudflareHandler(app),
};
