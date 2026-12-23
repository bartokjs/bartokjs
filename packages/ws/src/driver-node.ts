import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { WebSocket, WebSocketServer } from "ws";
import type { Connection, Handshake } from "./connection.ts";

// The library is loaded when the first connection is made, and by nobody
// who runs on a platform with WebSockets of its own.
let loading: Promise<typeof import("ws")> | undefined;

// The library's servers, which have no server of their own: one for each
// limit of a message, which is a server's and not a connection's there.
const servers = new Map<number, WebSocketServer>();

// What the events of such a server need to know of the request that they
// are for.
const handshakes = new WeakMap<IncomingMessage, Handshake>();

/** Upgrades a request on `node:http`, with the `ws` library. */
export function upgradeNode(handshake: Handshake): void | Promise<void> {
	const server = servers.get(handshake.maxMessageBytes);
	if (server) {
		hand(server, handshake);
		return;
	}

	return (loading ??= import("ws")).then((ws) => {
		hand(serverFor(ws, handshake.maxMessageBytes), handshake);
	});
}

function serverFor(ws: typeof import("ws"), maxPayload: number) {
	let server = servers.get(maxPayload);
	if (!server) {
		server = new ws.WebSocketServer({
			noServer: true,
			maxPayload,
			// The library would take the first that the client offers.
			handleProtocols: (_offered, req) =>
				handshakes.get(req)?.protocol ?? false,
		});
		server.on("headers", (lines, req) => {
			const headers = handshakes.get(req)?.headers;
			if (headers) {
				for (const [name, value] of headers) lines.push(`${name}: ${value}`);
			}
		});
		servers.set(maxPayload, server);
	}

	return server;
}

function hand(server: WebSocketServer, handshake: Handshake): void {
	const adapter = handshake.request.adapter as unknown as {
		req: IncomingMessage;
		upgrade: { socket: Duplex; head: Buffer };
	};
	const req = adapter.req;
	const listener = handshake.listener;

	handshakes.set(req, handshake);
	// A handshake that the library refuses is answered by it, and nothing
	// is called here.
	server.handleUpgrade(
		req,
		adapter.upgrade.socket,
		adapter.upgrade.head,
		(socket) => {
			socket.on("message", (data, isBinary) => {
				// A message comes whole, in one buffer.
				const bytes = data as Buffer;
				listener["~message"](isBinary ? bytes : bytes.toString());
			});
			socket.on("close", (code, reason) => {
				listener["~closed"](code, reason.toString());
			});
			// What the client did wrong: the library closes the connection
			// for it, and says so here first. Without a listener that would be
			// thrown at the process.
			socket.on("error", () => {});

			listener["~opened"](connectionOf(socket));
		},
	);
}

const BINARY = { binary: true };
const TEXT = { binary: false };

function connectionOf(socket: WebSocket): Connection {
	return {
		send(data, once) {
			if (typeof data !== "string") socket.send(data, BINARY);
			// The library writes a text to each socket as a string, which is
			// turned into bytes there every time.
			else if (once) socket.send((once.bytes ??= Buffer.from(data)), TEXT);
			else socket.send(data, TEXT);
		},
		ping() {
			socket.ping();
		},
		close(code, reason) {
			socket.close(code, reason);
		},
		terminate() {
			socket.terminate();
		},
		get buffered() {
			return socket.bufferedAmount;
		},
	};
}
