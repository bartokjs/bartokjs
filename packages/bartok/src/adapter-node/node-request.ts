import type { IncomingMessage, ServerResponse } from "node:http";
import type { Http2ServerRequest, Http2ServerResponse } from "node:http2";
import { Readable } from "node:stream";
import type { Awaitable } from "../composer.ts";
import type {
	Adapter,
	BartokRequest,
	RequestHeaders,
	RequestOwner,
} from "../request.ts";
import {
	isValidHost,
	parseRequestTarget,
	stripAbsoluteForm,
} from "../request-target.ts";
import { collect } from "./collect.ts";
import { NodeRequestHeaders } from "./node-headers.ts";

export type NodeIncoming = IncomingMessage | Http2ServerRequest;

export type NodeOutgoing = ServerResponse | Http2ServerResponse;

export class NodeRequest implements BartokRequest {
	/**
	 * Creates the request, or returns `undefined` when the request line must
	 * be answered with a 400: a target that `parseRequestTarget` rejects, an
	 * absolute-form target that does not agree with the `Host` header, or an
	 * HTTP/2 `:scheme` other than `http` and `https`.
	 */
	static create(
		req: NodeIncoming,
		res: NodeOutgoing,
		adapter: Adapter & RequestOwner,
	): NodeRequest | undefined {
		const scheme = req.headers[":scheme"];
		if (scheme !== undefined && scheme !== "http" && scheme !== "https") {
			return undefined;
		}

		const rawTarget = req.url || "/";
		let target: string | undefined = rawTarget;
		if (target.charCodeAt(0) !== 47 /* / */) {
			target = stripAbsoluteForm(target, rawHostOf(req));
			if (target === undefined) return undefined;
		}

		const parsed = parseRequestTarget(target);
		if (!parsed) return undefined;

		return new NodeRequest(
			req,
			res,
			adapter,
			rawTarget,
			parsed.path,
			parsed.queryString,
		);
	}

	readonly adapter: Adapter & RequestOwner;
	readonly method: string;
	readonly path: string;
	readonly queryString: string;
	readonly rawTarget: string;
	readonly stream: AsyncIterable<Uint8Array>;
	aborted = false;

	#req: NodeIncoming;
	#headers: NodeRequestHeaders | undefined;
	#rawBody: Buffer | string | undefined;
	#consumed = false;
	#abortReason: unknown;
	#abortController: AbortController | undefined;
	#signal: AbortSignal | undefined;

	/** Use `NodeRequest.create()`, which validates the request line. */
	constructor(
		req: NodeIncoming,
		res: NodeOutgoing,
		adapter: Adapter & RequestOwner,
		rawTarget: string,
		path: string,
		queryString: string,
	) {
		this.#req = req;
		this.adapter = adapter;
		this.method = req.method || "GET";
		this.rawTarget = rawTarget;
		this.path = path;
		this.queryString = queryString;
		this.stream = req;
		// Some hosts read the body into memory before the listener is called
		// and leave it on the request, as a buffer or as a string.
		this.#rawBody = (req as { rawBody?: Buffer | string }).rawBody;

		// The request stream's own "close" is no sign of an abort: Node emits it
		// as soon as the body has been read. The response closing before it was
		// ended is.
		res.once("close", () => {
			if (!res.writableEnded) this.#abort(undefined);
		});
		res.once("error", (error) => {
			this.#abort(error);
		});
		req.once("error", (error) => {
			this.#abort(error);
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

	get abortSignal(): AbortSignal {
		if (!this.#signal) {
			if (this.aborted) {
				this.#signal = AbortSignal.abort(this.#abortReason);
			} else {
				this.#abortController = new AbortController();
				this.#signal = this.#abortController.signal;
			}
		}

		return this.#signal;
	}

	#abort(reason: unknown): void {
		if (this.aborted) return;

		this.aborted = true;
		this.#abortReason = reason;
		this.#abortController?.abort(reason);
	}

	get bodyUsed(): boolean {
		return this.#consumed || Readable.isDisturbed(this.#req);
	}

	#consume(): void {
		if (this.#consumed) {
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

		return collect(this.stream, maxSize).then(
			(buffer) =>
				new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
		);
	}

	text(maxSize: number): Awaitable<string> {
		this.#consume();

		const rawBody = this.#rawBody;
		if (rawBody !== undefined) {
			return typeof rawBody === "string" ? rawBody : rawBody.toString("utf-8");
		}

		if (NO_BODY_METHODS.has(this.method)) {
			return "";
		}

		return collect(this.stream, maxSize).then((buffer) =>
			buffer.toString("utf-8"),
		);
	}

	toWebRequest(): Request {
		const url = this.toURL();
		if (!url) {
			throw new TypeError("The request has no valid host");
		}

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
		this.adapter.waitUntil(
			promise.then(undefined, (error: unknown) => {
				this.reportError(error);
			}),
		);
	}

	reportError(error: unknown): void {
		this.adapter.reportError(error, this);
	}
}

// HTTP/2 carries the host in `:authority`, HTTP/1 in `Host`.
function rawHostOf(req: NodeIncoming): string {
	const authority = req.headers[":authority"];
	if (typeof authority === "string") return authority;

	return req.headers.host ?? "";
}

const NO_BODY_METHODS = new Set(["GET", "HEAD", "TRACE"]);
