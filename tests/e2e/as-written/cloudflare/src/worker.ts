// The entry of the page, with a Durable Object as a project of Wrangler has
// one ("With Wrangler" there): a binding, `env.ROOM`. What is for the room
// goes to the one object that is the room, and everything else is the
// worker's own.
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { app } from "./app.ts";

const handle = createCloudflareHandler(app.createHandler());

export class Room {
	#state: DurableObjectState;
	#env: Env;

	constructor(state: DurableObjectState, env: Env) {
		this.#state = state;
		this.#env = env;
	}

	fetch(request: Request) {
		return handle(request, this.#env, this.#state);
	}
}

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		return new URL(request.url).pathname === "/chat"
			? env.ROOM.get(env.ROOM.idFromName("lobby")).fetch(request)
			: handle(request, env, ctx);
	},
};
