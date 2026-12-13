import { WebSocketHub } from "@bartokjs/ws";

// Whatever one client says is sent to all of them, the one that said it
// too.
export const room: WebSocketHub = new WebSocketHub({
	message: (_peer, data) => room.broadcast(data),
	// Nobody is to be cut off for being behind while the load runs.
	maxBufferBytesPerClient: 64 * 1024 * 1024,
});
