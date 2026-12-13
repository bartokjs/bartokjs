// Bartok with `@bartokjs/ws`, on the server of the runtime that this runs
// on: Node (where the connections are those of the `ws` library), Bun or
// Deno.
import { bartok, text } from "@bartokjs/bartok";
import { serve } from "@bartokjs/bartok/serve";
import { room } from "./bartok-common.ts";
import { webSocket } from "@bartokjs/ws";

const app = bartok()
	.get("/", () => text("Hi"))
	.get("/echo", ({ request }) =>
		webSocket(request, { onMessage: (peer, data) => peer.send(data) }),
	)
	.get("/room", room.handler);

serve(app, { port: 3000, silent: true, gracefulShutdown: false });
