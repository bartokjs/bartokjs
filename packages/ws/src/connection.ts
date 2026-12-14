import type { BartokRequest } from "@bartokjs/bartok";

/** What is sent and what arrives: a text, or bytes. */
export type WebSocketData = string | Uint8Array;

/**
 * What a peer needs of its connection, whichever platform made it. None of
 * it is called once the connection has said that it is closed.
 */
export interface Connection {
	/**
	 * A text that goes to many comes with `once`, the same one for each of
	 * them: where a platform can send a text as bytes, the bytes are made
	 * for the first and kept there for the rest.
	 */
	send(data: WebSocketData, once?: Once): void;
	/** Sends a ping, where the platform lets a program send one. */
	ping(): void;
	/** Starts to close: the other side is told, and answers. */
	close(code: number, reason: string): void;
	/** Closes without waiting for the other side, where the platform can. */
	terminate(): void;
	/** How many bytes wait for a client that does not read them. */
	readonly buffered: number;
}

/** What is made of a text once, for all that it is sent to. */
export interface Once {
	bytes?: Uint8Array;
}

/** What a connection tells of itself: a peer is this. */
export interface Listener {
	"~opened"(connection: Connection): void;
	"~message"(data: WebSocketData): void;
	"~closed"(code: number, reason: string): void;
}

/** What a platform is given to make a connection of a request. */
export interface Handshake {
	readonly request: BartokRequest;
	/**
	 * The headers of the response, for the answer to the handshake: without
	 * the ones that the handshake itself is made of.
	 */
	readonly headers: [string, string][];
	/** The subprotocol that was chosen, of those that the client offered. */
	readonly protocol: string | undefined;
	/** A message that is larger closes the connection (1009). */
	readonly maxMessageBytes: number;
	readonly listener: Listener;
}

/**
 * Makes the connection, with what the request's adapter has for it. What
 * it returns is what the adapter is given: see `Upgrade` in the core.
 */
export type Driver = (handshake: Handshake) => unknown;

/** The size of a message, as the limits count it: a text by its length. */
export function sizeOf(data: WebSocketData): number {
	return typeof data === "string" ? data.length : data.byteLength;
}

export const TOO_BIG = 1009;
