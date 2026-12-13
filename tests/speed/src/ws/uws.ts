// The WebSockets of uWebSockets.js by themselves. `/room` sends to each
// client in turn, as a hub of `@bartokjs/ws` does, and `/topic` has the
// library do it, with its topics.
import uWS, { type WebSocket } from "uWebSockets.js";

const sockets = new Set<WebSocket<unknown>>();
const maxBackpressure = 64 * 1024 * 1024;

const app = uWS
	.App()
	.ws("/echo", {
		maxBackpressure,
		message(socket, message, isBinary) {
			socket.send(message, isBinary);
		},
	})
	.ws("/room", {
		maxBackpressure,
		open(socket) {
			sockets.add(socket);
		},
		message(_socket, message, isBinary) {
			for (const other of sockets) other.send(message, isBinary);
		},
		close(socket) {
			sockets.delete(socket);
		},
	})
	.ws("/topic", {
		maxBackpressure,
		open(socket) {
			socket.subscribe("room");
		},
		message(_socket, message, isBinary) {
			app.publish("room", message, isBinary);
		},
	})
	.get("/", (res) => {
		res.end("Hi");
	})
	.listen(3000, () => {});
