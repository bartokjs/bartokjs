import {
	sizeOf,
	TOO_BIG,
	type Connection,
	type Handshake,
} from "./connection.ts";

// The two servers that have WebSockets of their own, Bun's and
// uWebSockets.js, which Bun's is made of. Both have one set of functions
// for all the connections of a server, and something that a connection
// carries from its upgrade on. The adapters' sets hand each event to the
// function of the same name in what the connection carries, which is made
// here.

// What is used of a WebSocket of Bun's.
interface BunSocket {
	send(data: string | Uint8Array): number;
	ping(): number;
	close(code?: number, reason?: string): void;
	terminate(): void;
	getBufferedAmount(): number;
}

/** Upgrades a request on Bun, with `server.upgrade()`. */
export function upgradeBun(handshake: Handshake): Response | undefined {
	const request = handshake.request;
	const adapter = request.adapter as unknown as {
		request: Request;
		server: {
			upgrade(
				request: Request,
				options: { data: unknown; headers: Headers },
			): boolean;
		};
	};
	const listener = handshake.listener;
	const max = handshake.maxMessageBytes;

	const headers = new Headers(handshake.headers);
	// Always said: left to itself, Bun answers with the first that the
	// client offers. An empty one makes it name none.
	headers.set("sec-websocket-protocol", handshake.protocol ?? "");

	const data = {
		open(socket: BunSocket) {
			listener["~opened"]({
				send(data) {
					// Bun has a limit of its own for what waits, for the whole
					// server, and drops what goes over it. A connection with a
					// message missing is worth nothing: it is closed.
					if (socket.send(data) === DROPPED_BY_BUN) socket.terminate();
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
					return socket.getBufferedAmount();
				},
			});
		},
		message(socket: BunSocket, message: string | Uint8Array) {
			// Bun has a limit for the whole server, and has let this one
			// through: this is a lower one, of the hub.
			if (sizeOf(message) > max) {
				socket.close(TOO_BIG, "");
				return;
			}

			listener["~message"](message);
		},
		close(_socket: BunSocket, code: number, reason: string) {
			listener["~closed"](code, reason);
		},
	};

	if (adapter.server.upgrade(adapter.request, { data, headers })) {
		// Bun has the connection, and wants nothing as an answer.
		return undefined;
	}

	request.reportError(
		new Error(
			"Bun did not upgrade a request to a WebSocket. Bun.serve() needs the WebSocket handlers for it: Bun.serve({ websocket: bunWebSocket, ... }), with bunWebSocket from bartokjs/bun. serve() adds them by itself.",
		),
	);
	return new Response(null, { status: 500 });
}

// What is used of a WebSocket of uWebSockets.js.
interface UwsSocket {
	send(data: string | Uint8Array, isBinary: boolean): number;
	ping(): number;
	end(code?: number, reason?: string): void;
	close(): void;
	getBufferedAmount(): number;
}

// And of its response, and of what its adapter keeps of the request.
interface UwsAdapter {
	res: {
		cork(write: () => void): void;
		writeStatus(status: string): unknown;
		writeHeader(name: string, value: string): unknown;
		upgrade(
			userData: unknown,
			key: string,
			protocol: string,
			extensions: string,
			context: unknown,
		): void;
	};
	upgrade: { key: string; extensions: string; context: unknown };
}

const decoder = new TextDecoder();

// What `send()` returns for a message that was not taken.
const DROPPED_BY_BUN = 0;
const DROPPED_BY_UWS = 2;

/** Upgrades a request on uWebSockets.js, with the response's `upgrade()`. */
export function upgradeUWebSockets(handshake: Handshake): void {
	const adapter = handshake.request.adapter as unknown as UwsAdapter;
	const listener = handshake.listener;
	const max = handshake.maxMessageBytes;

	const userData = {
		open(socket: UwsSocket) {
			listener["~opened"](connectionOf(socket));
		},
		message(socket: UwsSocket, message: ArrayBuffer, isBinary: boolean) {
			if (message.byteLength > max) {
				socket.end(TOO_BIG, "");
				return;
			}

			// The library takes its bytes back when this returns.
			listener["~message"](
				isBinary ? new Uint8Array(message.slice(0)) : decoder.decode(message),
			);
		},
		close(_socket: UwsSocket, code: number, reason: ArrayBuffer) {
			listener["~closed"](code, decoder.decode(reason));
		},
	};

	const res = adapter.res;
	const given = adapter.upgrade;
	res.cork(() => {
		res.writeStatus("101 Switching Protocols");
		for (const [name, value] of handshake.headers) {
			res.writeHeader(name, value);
		}
		res.upgrade(
			userData,
			given.key,
			handshake.protocol ?? "",
			given.extensions,
			given.context,
		);
	});
}

function connectionOf(socket: UwsSocket): Connection {
	return {
		send(data) {
			// The library has a limit of its own for what waits, the
			// behavior's `maxBackpressure`, and drops what goes over it. A
			// connection with a message missing is worth nothing: it is
			// closed.
			if (socket.send(data, typeof data !== "string") === DROPPED_BY_UWS) {
				socket.close();
			}
		},
		ping() {
			socket.ping();
		},
		close(code, reason) {
			socket.end(code, reason);
		},
		terminate() {
			socket.close();
		},
		get buffered() {
			return socket.getBufferedAmount();
		},
	};
}
