// The `ws` library by itself, on a server of Node.
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const server = createServer((_req, res) => res.end("Hi"));

const echo = new WebSocketServer({ noServer: true });
echo.on("connection", (socket) => {
	socket.on("message", (data, isBinary) => {
		socket.send(data, { binary: isBinary });
	});
});

const room = new WebSocketServer({ noServer: true });
room.on("connection", (socket) => {
	socket.on("message", (data, isBinary) => {
		for (const client of room.clients) client.send(data, { binary: isBinary });
	});
});

server.on("upgrade", (req, socket, head) => {
	const to = req.url === "/echo" ? echo : room;
	to.handleUpgrade(req, socket, head, (ws) => to.emit("connection", ws, req));
});

server.listen(3000);
