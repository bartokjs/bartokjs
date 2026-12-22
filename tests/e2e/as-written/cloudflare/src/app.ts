// What the page says besides its app of plugins: bindings, a cookie store
// with a secret, WebSockets, work behind a response.
import { env } from "cloudflare:workers";
import { bartok, json, text, type BartokRequest } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { bindings } from "bartokjs/cloudflare";
import { session, SignedCookieStore } from "bartokjs/session";
import { webSocket, WebSocketHub } from "@bartokjs/ws";
import { app as plugins } from "./plugins.ts";

// "A cookie store needs its secret when the module is loaded".
const keys = await SignedCookieStore.generateKeysFromSecrets([
	env.SESSION_SECRET,
]);

const signed = bartok()
	.use(cookie())
	.use(
		session({
			store: new SignedCookieStore(keys),
			cookieName: "signed",
			defaultData: { visits: 0 },
			maxAge: 86400,
		}),
	)
	.get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));

// A hub, which the worker gives to the one Durable Object (`worker.ts`).
const chat = new WebSocketHub<{ name: string }, { request: BartokRequest }>({
	upgrade: (ctx) => ({
		name: new URLSearchParams(ctx.request.queryString).get("name") ?? "nobody",
	}),
	open(peer) {
		peer.send(`hello ${peer.data.name}`);
	},
	message(peer, data) {
		chat.broadcast(
			`${peer.data.name}: ${String(data)}`,
			(other) => other !== peer,
		);
	},
});

export const app = bartok()
	.use("/signed", signed)
	.use(
		bartok()
			.use(bindings<Env>())
			// "Bindings" of the page, and a way to write what it reads.
			.get("/notes/{id}", async (ctx) =>
				json({ note: await ctx.env.NOTES.get(ctx.params.id) }),
			)
			.put("/notes/{id}", async (ctx) => {
				await ctx.env.NOTES.put(ctx.params.id, await ctx.request.text(1000));
				return text("Kept");
			})
			// Work that goes on behind the response.
			.post("/after/{id}", (ctx) => {
				const { NOTES } = ctx.env;
				const id = ctx.params.id;
				ctx.request.waitUntil(
					new Promise((resolve) => setTimeout(resolve, 500)).then(() =>
						NOTES.put(id, "written behind the response"),
					),
				);
				return text("Answered");
			})
			.get("/request", ({ request }) =>
				json({
					scheme: request.scheme,
					url: request.toURL()?.href ?? null,
					hasAddress: request.remoteAddress !== null,
					adapter: request.adapter.name,
				}),
			)
			.get("/echo", ({ request }) =>
				webSocket(request, {
					onOpen(peer) {
						peer.send("welcome");
					},
					onMessage(peer, data) {
						peer.send(data);
					},
				}),
			)
			.get("/chat", chat.handler),
	)
	.use(plugins);
