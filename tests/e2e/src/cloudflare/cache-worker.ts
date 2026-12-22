// The worker for the tests of the cache in workerd: routes behind
// `cache()` with the store of the Web Cache API, which is the platform's
// own there. `adapter-cloudflare/fixture-runner.ts` bundles it and runs it.
import { createCloudflareHandler } from "../../../../packages/bartokjs/src/adapter-cloudflare/cloudflare-handler.ts";
import { bartok } from "../../../../packages/bartokjs/src/http.ts";
import {
	BartokResponse,
	empty,
	json,
	text,
} from "../../../../packages/bartokjs/src/response.ts";
import { cache } from "../../../../packages/bartokjs/src/cache/response-cache.ts";
import { webCacheStore } from "../../../../packages/bartokjs/src/cache/web-cache-store.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const bytes = (text: string) => new TextEncoder().encode(text);

const asked: Record<string, number> = {};
const reported: string[] = [];

// What a route answers with, by the name in its path.
const answers: Record<string, (n: number) => unknown> = {
	text: (n) =>
		text(`text ${n}`, {
			headers: {
				"cache-control": "public, max-age=0, must-revalidate",
				etag: `"${n}"`,
				expires: "Thu, 01 Jan 1970 00:00:00 GMT",
				vary: "Accept-Language",
				"x-n": String(n),
			},
		}),
	json: (n) => json({ n, text: "héllo" }),
	bytes: () => new BartokResponse(new Uint8Array([0, 255, 1, 128])),
	generator: (n) =>
		new BartokResponse(
			(async function* () {
				yield bytes("a generator ");
				await sleep(5);
				yield bytes(String(n));
			})(),
			{ headers: { "content-type": "text/plain" } },
		),
	stream: (n) =>
		new BartokResponse(
			new ReadableStream<Uint8Array>({
				async start(controller) {
					controller.enqueue(bytes("a stream "));
					await sleep(5);
					controller.enqueue(bytes(String(n)));
					controller.close();
				},
			}),
			{ headers: { "content-type": "text/plain" } },
		),
	missing: (n) => text(`missing ${n}`, { status: 404, statusText: "Nowhere" }),
	nothing: () => new BartokResponse(null, { headers: { "x-empty": "yes" } }),
};

// Made where the module is loaded, as an app does it, and used by every
// request.
const stores = {
	default: webCacheStore(),
	named: webCacheStore({ name: "pages", prefix: "pages:" }),
	short: webCacheStore({ prefix: "short:" }),
};

const answer = (ctx: {
	params: { kind: string };
	request: { path: string };
}) => {
	const name = ctx.request.path;
	asked[name] = (asked[name] ?? 0) + 1;
	return answers[ctx.params.kind]!(asked[name]) as BartokResponse;
};

const app = bartok()
	.get("/seen", () => json({ asked, reported: reported.splice(0) }))
	.post("/remove/{store}{+key}", async (ctx) => {
		const store = stores[ctx.params.store as keyof typeof stores];
		await store.removeItem!(ctx.params.key);
		return empty();
	})
	.get(
		"/default/{kind}",
		cache({
			storage: stores.default,
			ttl: 60,
			vary: ["accept-language"],
			shouldCache: (response) => response.status < 500,
		}),
		answer,
	)
	.get("/named/{kind}", cache({ storage: stores.named, ttl: 60 }), answer)
	.get("/short/{kind}", cache({ storage: stores.short, ttl: 1 }), answer);

export default {
	fetch: createCloudflareHandler(
		app.createHandler({
			onUnhandledError: (error) => void reported.push(String(error)),
		}),
		{ onUnhandledError: (error) => void reported.push(String(error)) },
	),
};
