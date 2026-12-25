// The worker for the tests of the Cloudflare adapter: the app of the
// adapters' suite, as the `fetch` of a worker. `runner.ts` bundles
// it and runs it in workerd.
import {
	app,
	log,
	reported,
	unhandled,
} from "../../../../packages/bartokjs/src/adapter-fetch/fixture-app.ts";
import { bartok } from "../../../../packages/bartokjs/src/http.ts";
import { json } from "../../../../packages/bartokjs/src/response.ts";
import { bindings } from "../../../../packages/bartokjs/src/adapter-cloudflare/bindings.ts";
import { createCloudflareHandler } from "../../../../packages/bartokjs/src/adapter-cloudflare/cloudflare-handler.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// What only a worker has, before the app of the suite.
const worker = bartok()
	.get("/worker", bindings<{ GREETING: string }>(), ({ request, env }) => {
		const adapter = request.adapter;
		if (adapter.name !== "cloudflare") return json({ adapter: adapter.name });

		// Work that goes on after the response was sent.
		request.waitUntil(
			sleep(500).then(() => {
				log.push("the work after the response is done");
			}),
		);

		return json({
			adapter: adapter.name,
			greeting: env.GREETING,
			colo: typeof (adapter.request as { cf?: object }).cf,
			waitUntil: typeof adapter.ctx.waitUntil,
			// Code from strings is refused in a worker, and the matcher of
			// the routes does without it.
			codeFromStrings: (() => {
				try {
					return (new Function("return 1") as () => number)() === 1;
				} catch {
					return false;
				}
			})(),
		});
	})
	.use(app);

export default {
	fetch: createCloudflareHandler(
		worker.createHandler({ onUnhandledError: unhandled }),
		{ onUnhandledError: (error) => reported.push(String(error)) },
	),
};
