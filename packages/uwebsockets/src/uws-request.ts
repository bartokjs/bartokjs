import {
	RequestAbortedError,
	type Awaitable,
	type BartokRequest,
	type RequestHeaders,
} from "bartokjs";
import {
	HANDLER,
	isValidHost,
	parseRewriteTarget,
	type RequestOwner,
} from "bartokjs/adapter";
import type {
	HttpRequest,
	HttpResponse,
	us_socket_context_t,
} from "uWebSockets.js";
import { formatAddress } from "./address.ts";
import { Body } from "./body.ts";
import { FlatRequestHeaders, valueOf } from "./headers.ts";

/** Type of `request.adapter` for the requests of this adapter. */
export interface UWebSocketsAdapter {
	readonly name: "uwebsockets";
	/**
	 * The uWebSockets.js response. The library throws if it is used after
	 * the response was sent or after the client disconnected. Writing to it
	 * takes the response away from Bartok, which still tries to write its
	 * own response.
	 */
	readonly res: HttpResponse;
	/**
	 * The uWebSockets.js request. It is only valid until the handler's first
	 * `await`, because the library only keeps it for the duration of its own
	 * call. Bartok's request has a copy of everything in it.
	 */
	readonly req: HttpRequest;
	/**
	 * Arguments of the `upgrade()` of the library's response, other than the
	 * connection's user data. Only set for an upgrade request that arrived
	 * through the `upgrade` of a behavior from `createUWebSocketsBehavior()`.
	 * A body that is marked with `UPGRADE` reads them from the request that
	 * it receives.
	 */
	readonly upgrade?: UWebSocketsUpgrade;
}

/**
 * Values of an upgrade request that the library's `upgrade()` requires,
 * copied while the request could still be read.
 */
export interface UWebSocketsUpgrade {
	/** The `Sec-WebSocket-Key` header. */
	readonly key: string;
	/** The `Sec-WebSocket-Protocol` header: the client's subprotocols. */
	readonly protocol: string;
	/** The `Sec-WebSocket-Extensions` header. */
	readonly extensions: string;
	/** The library's third argument to the behavior's `upgrade`. */
	readonly context: us_socket_context_t;
}

/**
 * Upgrade values of each request that arrived through a behavior's
 * `upgrade`, by the request's response. Stored here and not on the
 * request, so that other requests do not need a field for them.
 *
 * @internal
 */
export const upgrades: WeakMap<HttpResponse, UWebSocketsUpgrade> =
	new WeakMap();

/**
 * Count of the requests in flight, which a closing server waits for. Only
 * `serve()` passes one to the handler. `count` is the number of requests
 * that left the library's call with a response that has not started or is
 * still being sent. `onNone` is called when the last of them ends. The
 * library has no count of its own.
 *
 * @internal
 */
export interface InFlight {
	count: number;
	onNone: (() => void) | undefined;
}

/**
 * Owner of a handler's requests.
 *
 * @internal
 */
export interface Owner extends RequestOwner {
	inFlight?: InFlight;
}

declare module "bartokjs" {
	interface Adapters {
		uwebsockets: UWebSocketsAdapter;
	}
}

// For the handler, which is in a module of its own: set from inside the
// class, which alone can reach its private fields. Not part of the
// package's interface.

/**
 * Prepares for the return of the uWebSockets.js call before the response
 * is sent. Registers the library's handler for a client disconnect, and
 * starts buffering the body, which would otherwise be lost.
 */
export let leave: (request: UWebSocketsRequest) => void;

/**
 * Whether the response can no longer be written, because it was sent or
 * the client disconnected.
 */
export let isOver: (request: UWebSocketsRequest) => boolean;

/**
 * Prepares for the end of the response. Resumes a paused request body first.
 * Otherwise, the connection would stay paused for the next request.
 */
export let finish: (request: UWebSocketsRequest) => void;

/**
 * Same as `finish`, for a response whose last chunk the library might not
 * accept whole. The request stays in flight for a closing server until
 * `settle`.
 */
export let finishLast: (request: UWebSocketsRequest) => void;

/** Reports that the whole response was sent, after a `finishLast`. */
export let settle: (request: UWebSocketsRequest) => void;

/** Whether the server counts the requests in flight. See `InFlight`. */
export let isCounted: (request: UWebSocketsRequest) => boolean;

/**
 * Registers a callback that is called once, if the client disconnects
 * before the response ends.
 */
export let whenGone: (
	request: UWebSocketsRequest,
	callback: () => void,
) => void;

export class UWebSocketsRequest implements BartokRequest {
	static {
		leave = (request) => request.#leave();
		isOver = (request) => !request.#open;
		finish = (request) => {
			request.#open = false;
			request.#body?.release();
			if (request.#counted) request.#settle();
		};
		finishLast = (request) => {
			request.#open = false;
			request.#body?.release();
		};
		settle = (request) => {
			if (request.#counted) request.#settle();
		};
		isCounted = (request) => request.#owner.inFlight !== undefined;
		whenGone = (request, callback) => {
			request.#onGone = callback;
		};
	}

	readonly method: string;
	readonly path: string;
	readonly queryString: string;

	#originalPath: string | undefined;

	get originalPath(): string {
		return this.#originalPath ?? this.path;
	}

	rewrite(path: string): void {
		const canonical = parseRewriteTarget(path);
		this.#originalPath ??= this.path;
		(this as { path: string }).path = canonical;
	}

	#res: HttpResponse;
	#req: HttpRequest;
	#owner: Owner;
	#scheme: "http" | "https";
	// The names and the values in turn, as the library gave them: the names
	// in lower case, a header that came twice in two places.
	#flat: string[];
	#headers: FlatRequestHeaders | undefined;
	#adapter: UWebSocketsAdapter | undefined;
	#address: string | null | undefined;
	// Whether the response can still be written, which is also how long the
	// library's response may be touched at all.
	#open = true;
	#left = false;
	// Whether a server that closes waits for this one.
	#counted = false;
	#aborted = false;
	#abortController: AbortController | undefined;
	#signal: AbortSignal | undefined;
	#onGone: (() => void) | undefined;
	#consumed = false;
	#body: Body | undefined;

	/**
	 * Must be created inside the uWebSockets.js call, while the library's
	 * request can be read. Copies the method and the headers.
	 */
	constructor(
		res: HttpResponse,
		req: HttpRequest,
		owner: Owner,
		scheme: "http" | "https",
		path: string,
		queryString: string,
	) {
		this.#res = res;
		this.#req = req;
		this.#owner = owner;
		this.#scheme = scheme;
		this.method = req.getCaseSensitiveMethod();
		this.path = path;
		this.queryString = queryString;

		const flat: string[] = [];
		sink = flat;
		req.forEach(collect);
		this.#flat = flat;
	}

	#leave(): void {
		if (this.#left || !this.#open) return;

		this.#left = true;
		const inFlight = this.#owner.inFlight;
		if (inFlight) {
			inFlight.count++;
			this.#counted = true;
		}
		this.#res.onAborted(() => {
			this.#aborted = true;
			this.#open = false;
			if (this.#counted) this.#settle();
			this.#abortController?.abort();
			this.#body?.fail(new RequestAbortedError());
			const onGone = this.#onGone;
			this.#onGone = undefined;
			onGone?.();
		});

		// A body comes whether it is asked for or not, and what the library
		// is not told to take is lost.
		if (!this.#body && !NO_BODY_METHODS.has(this.method)) {
			this.#body = new Body(this.#res);
		}
	}

	#settle(): void {
		this.#counted = false;
		const inFlight = this.#owner.inFlight!;
		if (--inFlight.count === 0) inFlight.onNone?.();
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): UWebSocketsAdapter {
		return (this.#adapter ??= {
			name: "uwebsockets",
			res: this.#res,
			req: this.#req,
			upgrade: upgrades.get(this.#res),
		});
	}

	get headers(): RequestHeaders {
		return (this.#headers ??= new FlatRequestHeaders(this.#flat));
	}

	get scheme(): "http" | "https" {
		return this.#scheme;
	}

	get rawHost(): string {
		return valueOf(this.#flat, "host") ?? "";
	}

	toURL(): URL | null {
		const host = this.rawHost;
		if (!isValidHost(host)) return null;

		try {
			return new URL(this.scheme + "://" + host + this.path + this.queryString);
		} catch {
			return null;
		}
	}

	// Asked of the library when it is first read, which costs what a small
	// response costs. The library answers for as long as its response is
	// good: once the response was sent or the client is gone, an address
	// that nobody read before is not to be had.
	get remoteAddress(): string | null {
		if (this.#address === undefined) {
			if (!this.#open) return null;
			this.#address = formatAddress(
				new Uint8Array(this.#res.getRemoteAddress()),
			);
		}

		return this.#address;
	}

	get aborted(): boolean {
		return this.#aborted;
	}

	get abortSignal(): AbortSignal {
		if (!this.#signal) {
			if (this.#aborted) {
				this.#signal = AbortSignal.abort();
			} else {
				this.#abortController = new AbortController();
				this.#signal = this.#abortController.signal;
			}
		}

		return this.#signal;
	}

	// A signal that was not made yet cannot have been given to anything,
	// so nothing can throw its reason.
	get "~abortReason"(): unknown {
		return this.#signal?.reason;
	}

	get bodyUsed(): boolean {
		return this.#consumed;
	}

	get stream(): AsyncIterable<Uint8Array> {
		return {
			[Symbol.asyncIterator]: () => {
				this.#consume();
				return this.#reader().iterate();
			},
		};
	}

	#consume(): void {
		if (this.#consumed) throw new TypeError("Body already used");
		this.#consumed = true;
	}

	// What reads the body. The library is told to take the body in when the
	// first reader asks, or when its call returns, whichever is first: one
	// that is asked for after a response that was sent at once has nothing
	// to read.
	#reader(): Body {
		let body = this.#body;
		if (!body) {
			if (!this.#open || this.#left) {
				throw new TypeError(
					"The request body cannot be read after its response was sent",
				);
			}
			body = this.#body = new Body(this.#res);
		}

		return body;
	}

	#collect<T>(
		maxSize: number,
		finish: (bytes: Buffer, borrowed: boolean) => T,
	): Promise<T> {
		if (this.#aborted) return Promise.reject(new RequestAbortedError());

		// A body that says it is too large is not read at all.
		if (maxSize && Number(valueOf(this.#flat, "content-length")) > maxSize) {
			return Promise.reject(new RangeError("Max size exceeded"));
		}

		let body: Body;
		try {
			body = this.#reader();
		} catch (error) {
			return Promise.reject(error as Error);
		}

		return body.collect(maxSize, finish);
	}

	bytes(maxSize: number): Awaitable<Uint8Array> {
		this.#consume();
		if (NO_BODY_METHODS.has(this.method)) return new Uint8Array();

		return this.#collect(maxSize, asBytes);
	}

	text(maxSize: number): Awaitable<string> {
		this.#consume();
		if (NO_BODY_METHODS.has(this.method)) return "";

		return this.#collect(maxSize, asText);
	}

	toWebRequest(path: string = this.path): Request {
		const host = this.rawHost;
		if (!isValidHost(host)) {
			throw new TypeError("The request has no valid host");
		}

		const url = this.scheme + "://" + host + path + this.queryString;

		let body: ReadableStream<Uint8Array> | null = null;
		if (!NO_BODY_METHODS.has(this.method)) {
			this.#consume();
			const reader = this.#reader();
			body = ReadableStream.from({
				[Symbol.asyncIterator]: () => reader.iterate(),
			});
		}

		const headers = new Headers();
		const flat = this.#flat;
		for (let i = 0; i < flat.length; i += 2) {
			headers.append(flat[i]!, flat[i + 1]!);
		}

		return new Request(url, {
			method: this.method,
			headers,
			signal: this.abortSignal,
			body,
			duplex: "half",
		});
	}

	waitUntil(promise: Promise<unknown>): void {
		this.#owner.waitUntil(
			promise.then(undefined, (error: unknown) => {
				this.reportError(error);
			}),
		);
	}

	reportError(error: unknown): void {
		this.#owner.reportError(error, this);
	}

	get closingSignal(): AbortSignal | undefined {
		return this.#owner.closingSignal;
	}

	get [HANDLER](): RequestOwner["handler"] {
		return this.#owner.handler;
	}
}

// One function for every request, and not one that is made for each: the
// library calls it for each header before the constructor goes on.
let sink: string[];
const collect = (name: string, value: string): void => {
	sink.push(name, value);
};

// A body that is given as it came, in one piece, is the library's own
// memory, which is good until the call returns: bytes that are kept are
// copied. One that was put together here is the request's own.
function asBytes(bytes: Buffer, borrowed: boolean): Uint8Array {
	return borrowed
		? Uint8Array.prototype.slice.call(bytes)
		: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

// As the decoder of the Fetch API does it, and so as `text()` of the other
// adapters: a byte order mark is left out.
function asText(bytes: Buffer): string {
	return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
		? bytes.toString("utf-8", 3)
		: bytes.toString("utf-8");
}

const NO_BODY_METHODS = new Set(["GET", "HEAD", "TRACE"]);
