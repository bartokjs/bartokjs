import type { BartokRequest } from "bartokjs";

/** A WebSocket message: a string, or bytes. */
export type WebSocketData = string | Uint8Array;

/**
 * A platform's connection, as a peer uses it. None of its methods is
 * called after the connection called `~closed`.
 */
export interface Connection {
	/**
	 * Sends a message. A text that is sent to many connections comes with
	 * the same `once` for each of them. A platform that can send a text as
	 * bytes encodes it for the first connection, and stores the bytes in
	 * `once` for the others.
	 */
	send(data: WebSocketData, once?: Once): void;
	/** Sends a ping, on platforms that support sending one. */
	ping(): void;
	/** Starts the closing handshake, which the other side answers. */
	close(code: number, reason: string): void;
	/** Closes without waiting for the other side, where the platform can. */
	terminate(): void;
	/** Number of bytes buffered for a client that has not read them yet. */
	readonly buffered: number;
}

/** A text's encoding, created once for every connection that it is sent to. */
export interface Once {
	bytes?: Uint8Array;
}

/** Receiver of a connection's events, implemented by a peer. */
export interface Listener {
	"~opened"(connection: Connection): void;
	"~message"(data: WebSocketData): void;
	"~closed"(code: number, reason: string): void;
}

/** Values that a driver receives to upgrade a request to a connection. */
export interface Handshake {
	readonly request: BartokRequest;
	/**
	 * Headers of the handshake response, other than the headers of the
	 * WebSocket handshake itself.
	 */
	readonly headers: [string, string][];
	/** The selected subprotocol, from those that the client offered. */
	readonly protocol: string | undefined;
	/** Maximum message size. A larger message closes the connection (1009). */
	readonly maxMessageBytes: number;
	readonly listener: Listener;
}

/**
 * Creates the connection from the values that the request's adapter
 * provides. The adapter receives the driver's return value. See `Upgrade`
 * in the core.
 */
export type Driver = (handshake: Handshake) => unknown;

/** Returns a message's size, as the limits count it: a text by its length. */
export function sizeOf(data: WebSocketData): number {
	return typeof data === "string" ? data.length : data.byteLength;
}

export const TOO_BIG = 1009;
