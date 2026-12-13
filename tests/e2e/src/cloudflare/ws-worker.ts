// The worker for the tests of WebSockets in workerd: `@bartokjs/ws` behind
// the adapter for Cloudflare Workers, both as they were built and named as
// a program names them. `runner.ts` bundles it and runs it.
//
// The same app runs in two places. In the worker, where a connection
// belongs to the request that made it, and nothing else may speak to it.
// And in a Durable Object (what is asked under `/room`), where all the
// connections are in one place, and a source can send to all of them.
import { bartok, json, text, type BartokRequest } from "@bartokjs/bartok";
import { createCloudflareHandler } from "@bartokjs/bartok/cloudflare";
import { webSocket, WebSocketSource } from "@bartokjs/ws";

const closed: [string, number, string][] = [];
const reported: string[] = [];

const chat = new WebSocketSource<
	{ name: string },
	{ request: BartokRequest; name: string | null }
>({
	upgrade: (ctx) =>
		ctx.name ? { name: ctx.name } : text("Who?", { status: 401 }),
	open: (peer) => peer.send(`hello ${peer.data.name}`),
	message(peer, data) {
		if (data === "leave") {
			peer.close(4001, "asked to");
			return;
		}
		chat.broadcast(
			`${peer.data.name}: ${data as string}`,
			(other) => other !== peer,
		);
	},
	close: (peer, code, reason) => closed.push([peer.data.name, code, reason]),
	headers: { "x-source": "here" },
	protocols: ["v2", "v1"],
});

const app = bartok()
	.afterSerialization((response) => {
		response.headers.set("x-hook", "ran");
	})
	.derive("name", (ctx) => ctx.request.toURL()!.searchParams.get("name"))
	.get("/echo", ({ request }) =>
		webSocket(request, {
			maxMessageBytes: 1000,
			onOpen: (peer) => peer.send("welcome"),
			onMessage(peer, data) {
				if (data === "throw") throw new Error("thrown by a message");
				peer.send(data);
			},
			onClose: (_peer, code, reason) => closed.push(["echo", code, reason]),
		}),
	)
	.get("/chat", chat.handler)
	.get("/seen", () => {
		const seen = {
			closed: closed.splice(0),
			reported: reported.splice(0),
			peers: chat.peers.size,
		};
		return json(seen);
	});

const handle = createCloudflareHandler(app.createHandler(), {
	onUnhandledError: (error) =>
		void reported.push(error instanceof Error ? error.message : String(error)),
});

interface Env {
	ROOM: {
		idFromName(name: string): unknown;
		get(id: unknown): { fetch(request: Request): Promise<Response> };
	};
}

export class Room {
	#state: { waitUntil(promise: Promise<unknown>): void };
	#env: Env;

	constructor(state: { waitUntil(promise: Promise<unknown>): void }, env: Env) {
		this.#state = state;
		this.#env = env;
	}

	fetch(request: Request): Response | Promise<Response> {
		return handle(
			new Request(request.url.replace("/room/", "/"), request),
			this.#env,
			this.#state,
		);
	}
}

export default {
	fetch(
		request: Request,
		env: Env,
		ctx: Parameters<typeof handle>[2],
	): Response | Promise<Response> {
		return new URL(request.url).pathname.startsWith("/room/")
			? env.ROOM.get(env.ROOM.idFromName("the one")).fetch(request)
			: handle(request, env, ctx);
	},
};
