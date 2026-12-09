// A worker of Cloudflare Workers. A worker has no disk: the files of
// `public` are the platform's to serve, as static assets, before the worker
// is asked.
import { createCloudflareHandler } from "@bartokjs/bartok/cloudflare";
import { app, report } from "./app.ts";

export default {
	fetch: createCloudflareHandler(
		app.createHandler({ onUnhandledError: report }),
	),
};
