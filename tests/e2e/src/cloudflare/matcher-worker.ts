// The worker for the tests of a route matcher that was written when the
// program was built: the core as it was built, named as a program names
// it. `runner.ts` bundles it and runs it in workerd, where code may not be
// made from a string, so `compileRouteMatcher` could not be used.
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./matcher-app.ts";
import matcher from "./matcher.gen.ts";

export default {
	fetch: createCloudflareHandler(
		app.createHandler({ compileMatcher: matcher }),
	),
};
