// Bartok with `@bartokjs/ws` on uWebSockets.js, which runs on Node alone.
import { bartok, text } from "@bartokjs/bartok";
import {
	createUWebSocketsBehavior,
	createUWebSocketsHandler,
} from "@bartokjs/uwebsockets";
import { webSocket } from "@bartokjs/ws";
import uWS from "uWebSockets.js";
import { room } from "./bartok-common.ts";

const app = bartok()
	.get("/", () => text("Hi"))
	.get("/echo", ({ request }) =>
		webSocket(request, { onMessage: (peer, data) => peer.send(data) }),
	)
	.get("/room", room.handler);

const handle = createUWebSocketsHandler(app.createHandler());

uWS
	.App()
	.ws(
		"/*",
		createUWebSocketsBehavior(handle, { maxBackpressure: 64 * 1024 * 1024 }),
	)
	.any("/*", handle)
	.listen(3000, () => {});
