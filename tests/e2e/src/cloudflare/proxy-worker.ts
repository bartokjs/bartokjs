// The worker for the tests of the proxy in workerd. The server that it
// asks is one of the tests, on a port that is known when they run: each
// request names it in a header.
import { createCloudflareHandler } from "../../../../packages/bartokjs/src/adapter-cloudflare/cloudflare-handler.ts";
import { bartok } from "../../../../packages/bartokjs/src/http.ts";
import type { Mount } from "../../../../packages/bartokjs/src/mount.ts";
import { proxy } from "../../../../packages/bartokjs/src/proxy/proxy.ts";
import { json } from "../../../../packages/bartokjs/src/response.ts";

const reported: string[] = [];
const made = new Map<string, Mount>();

const app = bartok()
	.get("/seen", () => json(reported.splice(0)))
	.all("/api{+rest}", (ctx) => {
		const target = ctx.request.headers.get("x-target")!;
		let to = made.get(target);
		if (!to) made.set(target, (to = proxy(target)));

		// The prefix of this route is `/`: the path is passed as it is.
		return to.handler(ctx);
	});

export default {
	fetch: createCloudflareHandler(app.createHandler(), {
		onUnhandledError: (error) => void reported.push(String(error)),
	}),
};
