// The WebSockets of Bun by themselves. `/room` sends to each client in
// turn, as a hub of `@bartokjs/ws` does, and `/topic` has Bun do it, with
// its topics.
import type { ServerWebSocket } from "bun";

type Socket = ServerWebSocket<{ path: string }>;
const sockets = new Set<Socket>();

const server = Bun.serve({
	port: 3000,
	fetch(request, server) {
		const path = new URL(request.url).pathname;
		if (path !== "/" && server.upgrade(request, { data: { path } })) return;
		return new Response("Hi");
	},
	websocket: {
		backpressureLimit: 64 * 1024 * 1024,
		open(socket: Socket) {
			if (socket.data.path === "/room") sockets.add(socket);
			else if (socket.data.path === "/topic") socket.subscribe("room");
		},
		message(socket: Socket, message) {
			const path = socket.data.path;
			if (path === "/echo") {
				socket.send(message);
			} else if (path === "/room") {
				for (const other of sockets) other.send(message);
			} else {
				server.publish("room", message);
			}
		},
		close(socket: Socket) {
			sockets.delete(socket);
		},
	},
});
