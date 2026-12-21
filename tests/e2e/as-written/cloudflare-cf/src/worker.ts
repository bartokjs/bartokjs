// The entry of the page, in the form that `@bartokjs/ws` gives for a worker
// with a Durable Object: what is for the room goes to the one object that
// is the room, and everything else is the worker's own.
import { DurableObject } from "cloudflare:workers";
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./app.ts";

const handle = createCloudflareHandler(app.createHandler());

export class Room extends DurableObject<Env> {
	override fetch(request: Request) {
		return handle(request, this.env, this.ctx);
	}
}

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		// The class is an export of this worker, which the context has: no
		// binding names it.
		const rooms = ctx.exports.Room;
		return new URL(request.url).pathname === "/chat"
			? rooms.get(rooms.idFromName("lobby")).fetch(request)
			: handle(request, env, ctx);
	},
};
