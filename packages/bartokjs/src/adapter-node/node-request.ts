import type { IncomingMessage, ServerResponse } from "node:http";
import type { Http2ServerRequest, Http2ServerResponse } from "node:http2";
import { Readable, type Duplex } from "node:stream";
import type { Awaitable } from "../composer.ts";
import {
	clientAddress,
	HANDLER,
	RequestAbortedError,
	type BartokRequest,
	type RequestHeaders,
	type RequestOwner,
} from "../request.ts";
import {
	isValidHost,
	parseRequestTarget,
	parseRewriteTarget,
	stripAbsoluteForm,
} from "../request-target.ts";
import { NodeRequestHeaders } from "./node-headers.ts";

export type NodeIncoming = IncomingMessage | Http2ServerRequest;

export type NodeOutgoing = ServerResponse | Http2ServerResponse;

/** The `adapter` of a request of the Node adapter. */
export interface NodeAdapter {
	readonly name: "node-http";
	/**
	 * Node's own request. Its `url` is the request target exactly as the
	 * client sent it, before any parsing.
	 */
	readonly req: NodeIncoming;
	/**
	 * Node's own response. Writing to it takes the response away from
	 * Bartok, which still tries to write its own.
	 */
	readonly res: NodeOutgoing;
	/**
	 * Connection of an upgrade request that came through the server's
	 * `upgrade` event (`createNodeUpgradeListener()`), and the bytes that
	 * were read from it after the request. A body that is marked with
	 * `UPGRADE` receives the request, and gets these from it.
	 */
	readonly upgrade?: NodeUpgrade;
}

/**
 * Arguments that Node passes to a listener for `upgrade` with the request.
 */
export interface NodeUpgrade {
	readonly socket: Duplex;
	readonly head: Buffer;
}

/**
 * Connection of each request that came through the `upgrade` event, keyed
 * by the request's response. Kept here and not on the request, so that
 * other requests do not need a field for it.
 *
 * @internal
 */
export const upgrades: WeakMap<NodeOutgoing, NodeUpgrade> = new WeakMap();

// By the package's name, not by a relative path: this is what the built
// declarations need, where the files are no longer what they are here. The
// tsconfig maps the name to the source.
declare module "bartokjs" {
	interface Adapters {
		"node-http": NodeAdapter;
	}
}

export class NodeRequest implements BartokRequest {
	/**
	 * Creates the request, or returns `undefined` when the request line must
	 * be answered with a 400: a target that `parseRequestTarget` rejects, an
	 * absolute-form target that does not agree with the `Host` header, or an
	 * HTTP/2 `:scheme` other than `http` and `https`.
	 *
	 * The request is an instance of the class that this method is called on.
	 */
	static create(
		this: typeof NodeRequest,
		req: NodeIncoming,
		res: NodeOutgoing,
		owner: RequestOwner,
	): NodeRequest | undefined {
		const scheme = req.headers[":scheme"];
		if (scheme !== undefined && scheme !== "http" && scheme !== "https") {
			return undefined;
		}

		let target: string | undefined = req.url || "/";
		if (target.charCodeAt(0) !== 47 /* / */) {
			target = stripAbsoluteForm(target, rawHostOf(req));
			if (target === undefined) return undefined;
		}

		const parsed = parseRequestTarget(target);
		if (!parsed) return undefined;

		// The class that was asked, which behind a proxy is one on top of
		// this.
		return new this(req, res, owner, parsed.path, parsed.queryString);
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

	#req: NodeIncoming;
	#res: NodeOutgoing;
	#owner: RequestOwner;
	#adapter: NodeAdapter | undefined;
	// No listener that detects a disconnecting client is attached until
	// `abortSignal` is read: until then the abort is read from the
	// response's state. Listeners for every request cost about 2 percent
	// under load, and most requests never look.
	#watched = false;
	#aborted = false;
	#headers: NodeRequestHeaders | undefined;
	#rawBody: Buffer | string | undefined;
	#consumed = false;
	#abortController: AbortController | undefined;
	#signal: AbortSignal | undefined;
	#requestWatched = false;
	#rejectBody: ((error: unknown) => void) | undefined;

	/** Use `NodeRequest.create()`, which validates the request line. */
	constructor(
		req: NodeIncoming,
		res: NodeOutgoing,
		owner: RequestOwner,
		path: string,
		queryString: string,
	) {
		this.#req = req;
		this.#res = res;
		this.#owner = owner;
		this.method = req.method || "GET";
		this.path = path;
		this.queryString = queryString;
		// Some hosts read the body into memory before the listener is called
		// and leave it on the request, as a buffer or as a string.
		this.#rawBody = (req as { rawBody?: Buffer | string }).rawBody;
	}

	// The request stream's own "close" is no sign of an abort: Node emits it
	// as soon as the body has been read. The response closing before it was
	// ended is.
	#watch(): void {
		const res = this.#res;
		this.#watched = true;
		res.once("close", () => {
			if (!res.writableEnded) this.#abort();
		});
		res.once("error", () => {
			this.#abort();
		});
		this.#watchRequest();
	}

	// The request gets one "error" listener, which serves both the abort state
	// and a body that is being read. A second listener for the same event would
	// make Node's EventEmitter allocate an array for each request, and in some
	// launches V8 then decides to allocate those arrays in the old generation,
	// which made every garbage collection slower (about 7 percent in
	// throughput on a workload that reads bodies).
	#watchRequest(): void {
		if (this.#requestWatched) return;

		this.#requestWatched = true;
		this.#req.once("error", (error) => {
			this.#abort();
			this.#rejectBody?.(new RequestAbortedError(error));
		});
	}

	// Reads the whole body, and gives what `finish` makes of its pieces:
	// they are handed over as they came, so that a body that came in one
	// piece, as most do, is not copied, and nothing waits a second time for
	// what is made of it. A body larger than `maxSize` rejects the read with
	// a `RangeError`.
	#collect<T>(
		maxSize: number,
		finish: (chunks: Buffer[], size: number) => T,
	): Promise<T> {
		if (this.aborted) return Promise.reject(new RequestAbortedError());

		const req = this.#req;

		// A body that says it is too large is not read at all.
		if (maxSize && Number(req.headers["content-length"]) > maxSize) {
			return Promise.reject(new RangeError("Max size exceeded"));
		}

		return new Promise((resolve, reject) => {
			this.#rejectBody = reject;
			this.#watchRequest();

			let totalSize = 0;
			const chunks: Buffer[] = [];

			const onData = (chunk: Buffer) => {
				totalSize += chunk.length;
				if (maxSize && totalSize > maxSize) {
					// The request is left alone, so that an answer (a 413) can
					// still be sent: a client that is busy sending only sees it if
					// the connection stays open. Node reads the rest and drops
					// it, as it does for any body that nothing reads. Destroying
					// the request, or answering with `connection: close`, makes
					// the client see a broken connection and no answer.
					req.off("data", onData);
					req.off("end", onEnd);
					req.off("close", onClose);
					chunks.length = 0;
					req.resume();
					reject(new RangeError("Max size exceeded"));
					return;
				}

				chunks.push(chunk);
			};

			const onEnd = () => {
				req.off("close", onClose);

				// An HTTP/2 request whose stream the client reset ends as a
				// whole one does, with the part of the body that arrived (up to
				// Node 26.13).
				if (brokenOff(req)) {
					this.#abort();
					reject(new RequestAbortedError());
					return;
				}

				// What is thrown here would be thrown at Node, and not at
				// who reads.
				try {
					resolve(finish(chunks, totalSize));
				} catch (error) {
					reject(error as Error);
				}
			};

			// Newer versions of Node destroy such a request, which then has
			// neither an "end" nor an "error": without this the read would
			// never be over. One that was not destroyed still has its "end" to
			// come, after its "close".
			const onClose = () => {
				if (!brokenOff(req) && !req.destroyed) return;
				this.#abort();
				reject(new RequestAbortedError());
			};

			req.on("data", onData);
			req.once("end", onEnd);
			// A request of HTTP/1 that is broken off has an "error".
			if (req.httpVersionMajor === 2) req.once("close", onClose);
		});
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): NodeAdapter {
		return (this.#adapter ??= {
			name: "node-http",
			req: this.#req,
			res: this.#res,
			upgrade: upgrades.get(this.#res),
		});
	}

	get headers(): RequestHeaders {
		return (this.#headers ??= new NodeRequestHeaders(this.#req.headers));
	}

	get scheme(): "http" | "https" {
		return (this.#req.socket as { encrypted?: boolean }).encrypted
			? "https"
			: "http";
	}

	get rawHost(): string {
		return rawHostOf(this.#req);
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

	get remoteAddress(): string | null {
		// A connection that is gone, or a Unix socket, has none.
		const address = this.#req.socket.remoteAddress;
		return address ? clientAddress(address) : null;
	}

	get aborted(): boolean {
		if (this.#aborted) return true;

		// Without listeners, the response's own state tells: Node destroys a
		// response when its connection closes, and if it had not been ended by
		// then, the client went away.
		const res = this.#res;
		if (this.#watched || res.writableEnded) return false;

		// What is seen is kept: once the response has been ended, its state
		// no longer says which of the two came first. An HTTP/2 response
		// keeps the state on its stream.
		return (this.#aborted =
			(res as ServerResponse).destroyed ??
			(res as Http2ServerResponse).stream.destroyed);
	}

	get abortSignal(): AbortSignal {
		if (!this.#signal) {
			if (this.aborted) {
				this.#signal = AbortSignal.abort();
			} else {
				this.#abortController = new AbortController();
				this.#signal = this.#abortController.signal;

				// A signal has to be told, so the listeners are needed from here.
				this.#watch();
			}
		}

		return this.#signal;
	}

	// A signal that was not made yet cannot have been given to anything,
	// so nothing can throw its reason.
	get "~abortReason"(): unknown {
		return this.#signal?.reason;
	}

	// The reason is the default one, an `AbortError`, as on the other
	// runtimes: that name is what code that was given a signal goes by.
	#abort(): void {
		if (this.#aborted) return;

		this.#aborted = true;
		this.#abortController?.abort();
	}

	// Where a host left the body on the request, it has read Node's stream
	// to do so, and that says nothing of what was read here.
	get bodyUsed(): boolean {
		return (
			this.#consumed ||
			(this.#rawBody === undefined && Readable.isDisturbed(this.#req))
		);
	}

	// Node's own request, until the body was read whole: a stream that has
	// ended gives nothing without a word, where the other platforms refuse.
	// A body that a host left on the request is one piece, and is used once
	// it is asked for.
	get stream(): AsyncIterable<Uint8Array> {
		if (this.#consumed) return USED;
		if (this.#rawBody === undefined) return chunksOf(this.#req);

		return {
			[Symbol.asyncIterator]: () => {
				this.#consume();
				return pieceOf(this.#raw(0));
			},
		};
	}

	// The body that a host left on the request, as bytes. It is whole and
	// in memory already, so the limit is not about what is read: it is held
	// for what the app is given to work on, as it is where a body is read
	// from the connection.
	#raw(maxSize: number): Buffer {
		let rawBody = this.#rawBody!;
		if (typeof rawBody === "string") {
			// A character is a byte at least.
			if (maxSize && rawBody.length > maxSize) {
				throw new RangeError("Max size exceeded");
			}
			rawBody = Buffer.from(rawBody);
		}

		if (maxSize && rawBody.byteLength > maxSize) {
			throw new RangeError("Max size exceeded");
		}

		return rawBody;
	}

	// A body that was read through `stream` is used as well. Waiting for a
	// stream that has ended would never be over. Where a host left the body
	// on the request, or the method has none, the stream is not what is read.
	#consume(): void {
		if (
			this.#consumed ||
			(this.#rawBody === undefined &&
				!NO_BODY_METHODS.has(this.method) &&
				Readable.isDisturbed(this.#req))
		) {
			throw new TypeError("Body already used");
		}

		this.#consumed = true;
	}

	bytes(maxSize: number): Awaitable<Uint8Array> {
		this.#consume();

		if (this.#rawBody !== undefined) {
			const rawBody = this.#raw(maxSize);
			return new Uint8Array(
				rawBody.buffer,
				rawBody.byteOffset,
				rawBody.byteLength,
			);
		}

		if (NO_BODY_METHODS.has(this.method)) {
			return new Uint8Array();
		}

		return this.#collect(maxSize, asBytes);
	}

	text(maxSize: number): Awaitable<string> {
		this.#consume();

		const rawBody = this.#rawBody;
		if (rawBody !== undefined) {
			if (typeof rawBody !== "string") return decoded(this.#raw(maxSize));

			// A string of two bytes for a character at least cannot be within
			// the limit, and any other is counted.
			if (
				maxSize &&
				(rawBody.length > maxSize || Buffer.byteLength(rawBody) > maxSize)
			) {
				throw new RangeError("Max size exceeded");
			}
			return rawBody.charCodeAt(0) === 0xfeff ? rawBody.slice(1) : rawBody;
		}

		if (NO_BODY_METHODS.has(this.method)) {
			return "";
		}

		return this.#collect(maxSize, asText);
	}

	toWebRequest(path: string = this.path): Request {
		const host = this.rawHost;
		if (!isValidHost(host)) {
			throw new TypeError("The request has no valid host");
		}

		// As a string: a `Request` parses what it is given in any case, and
		// a `URL` made first would be parsed a second time.
		const url = this.scheme + "://" + host + path + this.queryString;

		let body: ReadableStream<Uint8Array> | null = null;
		if (!NO_BODY_METHODS.has(this.method)) {
			this.#consume();
			// A body that was already buffered is preferred: the stream it came
			// from may be drained. As bytes, since a `Request` takes no piece
			// that is a string.
			const source =
				this.#rawBody !== undefined ? Readable.from([this.#raw(0)]) : this.#req;
			body = Readable.toWeb(source) as ReadableStream<Uint8Array>;
		}

		return new Request(url, {
			method: this.method,
			headers: new Headers([...this.headers]),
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

// The bytes are always copied: a piece of a body is a part of the memory
// that Node read into, which is larger, and would be kept with it.
function asBytes(chunks: Buffer[], size: number): Uint8Array {
	const buffer = Buffer.concat(chunks, size);
	return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function asText(chunks: Buffer[], size: number): string {
	return decoded(
		chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, size),
	);
}

// As the decoder of the Fetch API does it, and so as `text()` of the other
// runtimes: a byte order mark is left out.
function decoded(buffer: Buffer): string {
	return buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
		? buffer.toString("utf-8", 3)
		: buffer.toString("utf-8");
}

// HTTP/2 carries the host in `:authority`, HTTP/1 in `Host`.
function rawHostOf(req: NodeIncoming): string {
	const authority = req.headers[":authority"];
	if (typeof authority === "string") return authority;

	return req.headers.host ?? "";
}

const NO_BODY_METHODS = new Set(["GET", "HEAD", "TRACE"]);

// Whether the client broke the request off. An HTTP/2 request whose stream
// was reset calls itself complete, so `complete` does not say it. Read as
// the flag of HTTP/2: the one of HTTP/1 is the same, and is deprecated in
// the types.
const brokenOff = (req: NodeIncoming): boolean =>
	(req as Http2ServerRequest).aborted;

// The chunks of Node's request. A read that fails before the whole message
// has arrived fails because the client is gone, whatever Node calls it
// (`aborted`, a premature close, a reset stream of HTTP/2). One more
// reaction for each chunk: 25 to 30 ns, measured.
function chunksOf(req: NodeIncoming): AsyncIterable<Uint8Array> {
	const failed = (error: unknown): never => {
		throw brokenOff(req) || !req.complete
			? new RequestAbortedError(error)
			: error;
	};

	return {
		[Symbol.asyncIterator]() {
			const inner = (req as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
			return {
				next: () => inner.next().then(undefined, failed),
				return: (value?: unknown) => inner.return!(value),
			};
		},
	};
}

// A body that is whole already, as the one piece of a stream.
async function* pieceOf(
	bytes: Uint8Array,
): AsyncGenerator<Uint8Array, void, undefined> {
	if (bytes.byteLength > 0) yield bytes;
}

// What `stream` is once the body was read whole.
const USED: AsyncIterable<Uint8Array> = {
	[Symbol.asyncIterator]: () => ({
		next: () => Promise.reject(new TypeError("Body already used")),
	}),
};
