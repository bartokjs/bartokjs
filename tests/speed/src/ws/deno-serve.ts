// The WebSockets of Deno by themselves.
const sockets = new Set<WebSocket>();

Deno.serve({ port: 3000, onListen() {} }, (request) => {
	const path = new URL(request.url).pathname;
	if (path === "/") return new Response("Hi");

	const { socket, response } = Deno.upgradeWebSocket(request);
	socket.binaryType = "arraybuffer";

	if (path === "/echo") {
		socket.onmessage = (event) => socket.send(event.data as string);
	} else {
		socket.onopen = () => sockets.add(socket);
		socket.onclose = () => sockets.delete(socket);
		socket.onmessage = (event) => {
			for (const other of sockets) other.send(event.data as string);
		};
	}

	return response;
});
