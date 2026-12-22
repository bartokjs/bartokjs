import { bartok } from "bartokjs";
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { pages } from "./routes.gen.ts";

// The pages are the files in `src/routes`. The plugin in `vite.config.ts`
// generates `routes.gen.ts` from them.
const app = bartok().use(pages);

export default {
	fetch: createCloudflareHandler(app.createHandler()),
};
