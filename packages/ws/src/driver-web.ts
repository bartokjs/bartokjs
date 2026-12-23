import {
	sizeOf,
	TOO_BIG,
	type Connection,
	type Handshake,
} from "./connection.ts";

// What is used of a `WebSocket` as the platforms of the Fetch API have it,
// in place of the types of any of them.
interface WebSocketLike {
	binaryType: string;
	readonly readyState: number;
	readonly bufferedAmount?: number;
	send(data: string | Uint8Array): void;
	close(code?: number, reason?: string): void;
	addEventListener(
		type: "open" | "error",
		listener: (event: unknown) => void,
	): void;
	addEventListener(
		type: "message",
		listener: (event: { data: string | ArrayBuffer }) => void,
	): void;
	addEventListener(
		type: "close",
		listener: (event: { code: number; reason: string }) => void,
	): void;
}

declare const Deno: {
	upgradeWebSocket(
		request: Request,
		options?: { protocol?: string },
	): { socket: WebSocketLike; response: Response };
};

declare const WebSocketPair: new () => {
	0: unknown;
	1: WebSocketLike & { accept(): void };
};

const OPEN = 1;
const ABNORMAL = 1006;

/** Upgrades a request on Deno, with `Deno.upgradeWebSocket()`. */
export function upgradeDeno(handshake: Handshake): Response {
	const adapter = handshake.request.adapter as unknown as { request: Request };
	const protocol = handshake.protocol;
	const { socket, response } = Deno.upgradeWebSocket(
		adapter.request,
		protocol ? { protocol } : undefined,
	);

	for (const [name, value] of handshake.headers) {
		response.headers.append(name, value);
	}

	wire(socket, handshake, false);
	return response;
}

/**
 * Upgrades a request on Cloudflare Workers, with a `WebSocketPair`. The
 * client's end goes to the platform in the response, and the driver uses
 * the server's end.
 */
export function upgradeCloudflare(handshake: Handshake): Response {
	const pair = new WebSocketPair();
	const server = pair[1];
	server.accept();

	const headers = new Headers(handshake.headers);
	if (handshake.protocol) {
		headers.set("sec-websocket-protocol", handshake.protocol);
	}

	const response = new Response(null, {
		status: 101,
		headers,
		webSocket: pair[0],
	} as ResponseInit);

	// The end that was accepted is open from the start.
	wire(server, handshake, true);
	return response;
}

// A `WebSocket` of the web counts a message as waiting from the moment
// that it is sent, before anything has tried to give it to the client. So
// what waits says nothing of the client while messages are still being
// sent in one go: three of them would look like a client that is behind.
// What tells is what was waiting when the sending began, and that is what
// a connection says until the platform has had its turn. This counts the
// turns, with one timer for all the connections that send in one.
let turn = 0;
let turning = false;
const nextTurn = () => {
	turning = false;
	turn++;
};

function wire(socket: WebSocketLike, handshake: Handshake, open: boolean) {
	const listener = handshake.listener;
	const max = handshake.maxMessageBytes;
	socket.binaryType = "arraybuffer";

	// The turn in which this connection last began to send, and what
	// waited then.
	let sentIn = -1;
	let waitedThen = 0;

	const connection: Connection = {
		send(data) {
			if (socket.readyState !== OPEN) return;

			// Where nothing says what waits (Cloudflare Workers), there is
			// nothing to keep track of.
			if (sentIn !== turn && socket.bufferedAmount !== undefined) {
				sentIn = turn;
				waitedThen = socket.bufferedAmount;
				if (!turning) {
					turning = true;
					setTimeout(nextTurn, 0);
				}
			}

			socket.send(data);
		},
		// A `WebSocket` of the web has no way to send one.
		ping() {},
		close(code, reason) {
			try {
				socket.close(code, reason);
			} catch {
				// A code that the platform does not let a program say.
				socket.close();
			}
		},
		terminate() {
			try {
				socket.close();
			} catch {
				// Closed already.
			}

			// There is no way to close without the other side, and one that
			// is given up on may never answer. So the peer is told now; what
			// the platform says later is not heard a second time. What waits
			// for the client is the platform's to drop.
			listener["~closed"](ABNORMAL, "");
		},
		get buffered() {
			const waiting = socket.bufferedAmount ?? 0;
			return sentIn === turn ? Math.min(waiting, waitedThen) : waiting;
		},
	};

	if (open) {
		listener["~opened"](connection);
	} else {
		socket.addEventListener("open", () => listener["~opened"](connection));
	}

	socket.addEventListener("message", (event) => {
		const data =
			typeof event.data === "string" ? event.data : new Uint8Array(event.data);
		// The platform has taken the message already: the limit keeps it
		// from the program, and not from the memory.
		if (sizeOf(data) > max) {
			connection.close(TOO_BIG, "");
			return;
		}

		listener["~message"](data);
	});

	socket.addEventListener("close", (event) => {
		if (open) {
			// Workers wait for this end to close as well.
			try {
				socket.close(event.code, event.reason);
			} catch {
				// Closed already, or a code that cannot be said.
			}
		}

		listener["~closed"](event.code, event.reason);
	});

	// A close follows, which is what tells.
	socket.addEventListener("error", () => {});
}
