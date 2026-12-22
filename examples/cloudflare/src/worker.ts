import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./app.ts";

export default {
	fetch: createCloudflareHandler(app.createHandler()),
};
