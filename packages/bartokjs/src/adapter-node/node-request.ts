import type { IncomingMessage, ServerResponse } from "node:http";
import type { Http2ServerRequest, Http2ServerResponse } from "node:http2";
import { Readable, type Duplex } from "node:stream";
import type { Awaitable } from "../composer.ts";
import {
	clientAddress,
	HANDLER,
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
	 * With `lazyAbort`, no listener that detects a disconnecting client is
	 * attached until `abortSignal` is read (see `NodeListenerOptions`).
	 *
	 * The request is an instance of the class that this method is called on.
	 */
	static create(
		this: typeof NodeRequest,
		req: NodeIncoming,
		res: NodeOutgoing,
		owner: RequestOwner,
		lazyAbort = false,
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
		return new this(
			req,
			res,
			owner,
			parsed.path,
			parsed.queryString,
			lazyAbort,
		);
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
	// Set only while no listeners are attached yet: the abort is then read
	// from this response's state.
	#unwatched: NodeOutgoing | undefined;
	#aborted = false;
	#headers: NodeRequestHeaders | undefined;
	#rawBody: Buffer | string | undefined;
	#consumed = false;
	#abortReason: unknown;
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
		lazyAbort = false,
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

		if (lazyAbort) {
			this.#unwatched = res;
		} else {
			this.#watch(res);
		}
	}

	// The request stream's own "close" is no sign of an abort: Node emits it
	// as soon as the body has been read. The response closing before it was
	// ended is.
	#watch(res: NodeOutgoing): void {
		res.once("close", () => {
			if (!res.writableEnded) this.#abort(undefined);
		});
		res.once("error", (error) => {
			this.#abort(error);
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
			this.#abort(error);
			this.#rejectBody?.(error);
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
		if (this.aborted) {
			return Promise.reject(
				this.#abortReason ??
					new Error("The client disconnected before the request body was read"),
			);
		}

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
					chunks.length = 0;
					req.resume();
					reject(new RangeError("Max size exceeded"));
					return;
				}

				chunks.push(chunk);
			};

			const onEnd = () => {
				// What is thrown here would be thrown at Node, and not at
				// who reads.
				try {
					resolve(finish(chunks, totalSize));
				} catch (error) {
					reject(error as Error);
				}
			};

			req.on("data", onData);
			req.once("end", onEnd);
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
		const res = this.#unwatched;
		if (!res || res.writableEnded) return false;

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
				// When nothing was listening, the reason is the default one.
				this.#signal = AbortSignal.abort(this.#abortReason);
			} else {
				this.#abortController = new AbortController();
				this.#signal = this.#abortController.signal;

				// A signal has to be told, so the listeners are needed from here.
				const res = this.#unwatched;
				if (res) {
					this.#unwatched = undefined;
					this.#watch(res);
				}
			}
		}

		return this.#signal;
	}

	#abort(reason: unknown): void {
		if (this.#aborted) return;

		this.#aborted = true;
		this.#abortReason = reason;
		this.#abortController?.abort(reason);
	}

	get bodyUsed(): boolean {
		return this.#consumed || Readable.isDisturbed(this.#req);
	}

	// Node's own request, until the body was read whole: a stream that has
	// ended gives nothing without a word, where the other platforms refuse.
	get stream(): AsyncIterable<Uint8Array> {
		return this.#consumed ? USED : this.#req;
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

		let rawBody = this.#rawBody;
		if (rawBody !== undefined) {
			if (typeof rawBody === "string") rawBody = Buffer.from(rawBody);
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
			if (typeof rawBody !== "string") return decoded(rawBody);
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
			// from may be drained.
			const source =
				this.#rawBody !== undefined
					? Readable.from([this.#rawBody])
					: this.#req;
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

// What `stream` is once the body was read whole.
const USED: AsyncIterable<Uint8Array> = {
	[Symbol.asyncIterator]: () => ({
		next: () => Promise.reject(new TypeError("Body already used")),
	}),
};
