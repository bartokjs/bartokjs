import { bartok, json, text } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { session, SignedCookieStore } from "bartokjs/session";
import { timeout } from "bartokjs/timeout";

// "A session in a cookie can be signed": the keys are made when the
// service is compiled, with the snapshot of its modules.
const keys = await SignedCookieStore.generateKeysFromSecrets([
	"not a secret: this service is a test",
]);

export const app = bartok()
	.get("/request", ({ request }) =>
		json({
			scheme: request.scheme,
			url: request.toURL()?.href ?? null,
			hasAddress: request.remoteAddress !== null,
			forged: request.remoteAddress === "192.0.2.1",
			adapter: request.adapter.name,
		}),
	)
	// With the polyfill there is a signal to make.
	.get("/signal", timeout(5_000), (ctx) =>
		json({ aborted: ctx.timeout.signal.aborted }),
	)
	.use(cookie())
	.use(
		session({
			store: new SignedCookieStore(keys),
			defaultData: { visits: 0 },
			maxAge: 86400,
		}),
	)
	.get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
