import type { Awaitable } from "./composer.ts";

/**
 * An incoming HTTP request, the same on every platform Bartok runs on.
 *
 * It is modeled on the Fetch API's `Request` but is not one. Where a member
 * has a Fetch name it behaves the same or more strictly; anything that
 * behaves differently has a different name.
 *
 * The body readers are low-level and single-use. Prefer a body parser plugin
 * over reading the body directly.
 */
export interface BartokRequest {
	// --- Platform ---

	/**
	 * The adapter that created this request. One object is shared by every
	 * request of a server.
	 */
	readonly adapter: Adapter;

	// --- Request line and headers ---

	/** The HTTP method as sent, for example `"GET"`. */
	readonly method: string;

	/** The request headers. They cannot be changed. */
	readonly headers: RequestHeaders;

	// --- URL parts ---

	/**
	 * The path in canonical form, without the query string. It always starts
	 * with `/`. Dot segments are resolved and percent-encoding has one spelling
	 * (see `parseRequestTarget`), so this is the form to route and to look up
	 * files with. It is still percent-encoded.
	 */
	readonly path: string;

	/**
	 * The query string as sent, including the leading `?`, or the empty string
	 * when there is none.
	 */
	readonly queryString: string;

	/**
	 * The request target exactly as the client sent it, before any
	 * normalization. Not for routing.
	 */
	readonly rawTarget: string;

	/**
	 * The scheme of the connection, without a colon. It comes from the server
	 * and never from what the client claims.
	 */
	readonly scheme: "http" | "https";

	/**
	 * The host the client asked for, with the port if it sent one, exactly as
	 * sent. It is not validated or normalized and may be empty: check it
	 * before trusting it, or use `toURL()`.
	 */
	readonly rawHost: string;

	/**
	 * Builds a `URL` for this request, or returns `null` when `rawHost` is not
	 * a valid host. Each call returns a new object. Its `pathname` equals
	 * `path`.
	 */
	toURL(): URL | null;

	// --- Lifecycle ---

	/** Whether the client went away before the response was finished. */
	readonly aborted: boolean;

	/** Aborts when the client goes away before the response is finished. */
	readonly abortSignal: AbortSignal;

	// --- Body ---

	/** Whether the body has been read. */
	readonly bodyUsed: boolean;

	/** The body as a stream of byte chunks. */
	readonly stream: AsyncIterable<Uint8Array>;

	/**
	 * Reads the whole body into a byte array.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * It applies while reading from the stream: a body that was already
	 * buffered is returned as it is.
	 * @throws {TypeError} If the body has already been read.
	 * @throws {RangeError} If the body is larger than `maxSize`. The request
	 * stays usable for answering: a response, such as a 413, can still be sent.
	 */
	bytes(maxSize: number): Awaitable<Uint8Array>;

	/**
	 * Reads the whole body and decodes it as UTF-8.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * It applies while reading from the stream: a body that was already
	 * buffered is returned as it is.
	 * @throws {TypeError} If the body has already been read.
	 * @throws {RangeError} If the body is larger than `maxSize`. The request
	 * stays usable for answering: a response, such as a 413, can still be sent.
	 */
	text(maxSize: number): Awaitable<string>;

	/**
	 * Converts this request into a Fetch API `Request`. This reads the body.
	 *
	 * @throws {TypeError} If the body has already been read, if `rawHost` is
	 * not a valid host, or if the method is one the Fetch API refuses.
	 */
	toWebRequest(): Request;

	// --- Provided by the server ---

	/**
	 * Keeps the server alive until `promise` settles, for work that outlives
	 * the response. A rejection is passed to `reportError`.
	 */
	waitUntil(promise: Promise<unknown>): void;

	/**
	 * Reports an error that was caught and survived, so that it reaches the
	 * same place as errors nothing handled.
	 */
	reportError(error: unknown): void;
}

/**
 * Request headers. The Fetch API's `Headers` satisfies this interface, which
 * leaves out everything that changes them.
 */
export interface RequestHeaders {
	/** The value of a header, or `null`. Names are case-insensitive. */
	get(name: string): string | null;
	has(name: string): boolean;
	forEach(callback: (value: string, name: string, headers: this) => void): void;
	keys(): IterableIterator<string>;
	values(): IterableIterator<string>;
	entries(): IterableIterator<[string, string]>;
	[Symbol.iterator](): IterableIterator<[string, string]>;
}

/**
 * The adapter that connects Bartok to a platform. It is where facilities
 * that only some platforms have will live. A facility a platform lacks is
 * `undefined`, so portable code checks for it before using it.
 */
export interface Adapter {
	/**
	 * Identifies the adapter, not the runtime: `"node-http"` is the adapter for
	 * the `node:http` API, which also runs on Bun and Deno. For the rare
	 * portable code that has to tell platforms apart.
	 */
	readonly name: string;
}

/**
 * What an adapter provides, internally, for the requests it creates. The
 * request's own `waitUntil()` and `reportError()` are the public way in.
 */
export interface RequestOwner {
	/** Keeps the server alive until `promise` settles. It never rejects. */
	waitUntil(promise: Promise<unknown>): void;
	/** Receives the errors reported for a request. */
	reportError(error: unknown, request: BartokRequest): void;
}

/** The context every handler starts with. */
export interface BaseContext {
	request: BartokRequest;
}
