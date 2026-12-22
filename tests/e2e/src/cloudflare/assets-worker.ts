// The worker for the tests of static assets in workerd: an app with routes
// of its own, assets that a route gives behind a hook, and the assets for
// what no route takes. `runner.ts` bundles it and runs it with the folder
// `assets/` as the worker's assets.
import { bindings } from "../../../../packages/bartokjs/src/adapter-cloudflare/bindings.ts";
import { createCloudflareHandler } from "../../../../packages/bartokjs/src/adapter-cloudflare/cloudflare-handler.ts";
import { bartok } from "../../../../packages/bartokjs/src/http.ts";
import { json, text } from "../../../../packages/bartokjs/src/response.ts";

interface Env {
	ASSETS: { fetch(request: Request | URL | string): Promise<Response> };
}

const app = bartok()
	.use(bindings<Env>())
	.get("/api/hello", () => json({ hello: "world" }))
	.post("/api/hello", () => json({ posted: true }))
	// A route for the form of a page that is an asset.
	.post("/contact", () => json({ sent: true }))
	// A route with the path of an asset.
	.get("/style.css", () => text("from the route"))
	// One asset, whatever was asked for under the path: named by the
	// address that the assets serve it at, with the rest of the request.
	.get("/app{+rest}", (ctx) =>
		ctx.env.ASSETS.fetch(ctx.request.toWebRequest("/")),
	)
	// The same asset by the name of its file, from which the assets
	// redirect.
	.get("/by-file-name", (ctx) =>
		ctx.env.ASSETS.fetch(ctx.request.toWebRequest("/index.html")),
	)
	// And with nothing of the request.
	.get("/by-address-alone", (ctx) =>
		ctx.env.ASSETS.fetch("http://assets.local/index.html"),
	)
	// Assets behind a hook.
	.useGroup("/private", (group) =>
		group
			.beforeHandler((ctx) =>
				ctx.request.headers.get("authorization")
					? undefined
					: text("Who are you?", { status: 401 }),
			)
			.afterSerialization((response) => {
				response.headers.set("x-from", "the route");
			})
			// The request as it came, so that the assets see what it asks
			// for: a copy that is still good, for one.
			.get("{+rest}", (ctx) =>
				ctx.env.ASSETS.fetch(ctx.request.toWebRequest()),
			),
	);

export default {
	fetch: createCloudflareHandler(app.createHandler(), {
		// The assets, and the app's 405 where they have nothing either.
		onNoRoute: async (request, env: Env, _ctx, plain) => {
			const asset = await env.ASSETS.fetch(request);
			return plain.status === 405 && asset.status >= 400 ? plain : asset;
		},
	}),
};
