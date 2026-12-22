// "Plugins on Workers" of the page, as it is there, but for `Env`, which
// `wrangler types` wrote.
import { bartok, json, text, type BaseContext } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { cache, kvCacheStore, webCacheStore } from "bartokjs/cache";
import { bindings } from "bartokjs/cloudflare";
import { requestLog } from "bartokjs/log";
import { requestId } from "bartokjs/request-id";
import { KvSessionStore, session } from "bartokjs/session";

export const app = bartok()
	.use(bindings<Env>())
	.use(requestId({ from: "cf-ray" }))
	.use(requestLog())
	.use(cookie())
	.use(
		session({
			store: new KvSessionStore<BaseContext & { env: Env }>({
				getStore: (ctx) => ctx.env.SESSIONS,
			}),
			defaultData: { visits: 0 },
			maxAge: 86400,
		}),
	)
	.get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`))
	.get("/prices", cache({ storage: webCacheStore(), ttl: 60 }), () =>
		json({ at: Date.now() }),
	)
	.get(
		"/rates",
		cache<BaseContext & { env: Env }>({
			storage: (ctx) => kvCacheStore(ctx.env.CACHE),
			ttl: 60,
		}),
		() => json({ at: Date.now() }),
	)
	// Not on the page: what the ID of a request is, to compare with `cf-ray`.
	.get("/id", (ctx) => text(ctx.requestId));
