import type { Awaitable } from "../composer.ts";
import {
	HANDLER,
	OWN_WAYS,
	RequestAbortedError,
	type Adapter,
	type BartokRequest,
	type RequestHeaders,
	type RequestOwner,
} from "../request.ts";
import {
	isValidHost,
	parseRequestTarget,
	parseRewriteTarget,
} from "../request-target.ts";

// This file and its neighbours are what the adapters for runtimes with the
// Fetch API share: Bun, Deno, Cloudflare Workers, Fastly Compute. They are
// written for the least of them. Fastly's runtime has no `AbortSignal`, no
// `request.bytes()`, no async iteration of a stream and no
// `ReadableStream.from`, and it starts every request from a fresh copy of
// the module, so nothing here waits for a first request to be set up.

/** The parts of a request line that a Fetch `Request` still has. */
export interface FetchTarget {
	scheme: "http" | "https" | undefined;
	path: string;
	queryString: string;
}

/**
 * Extracts the path and the query string from a `request.url` whose host
 * the runtime has validated. Bun and Cloudflare Workers build the URL from
 * a host that they parsed, so the path starts at the first slash after the
 * scheme. (A runtime that puts the `Host` header into the URL unchanged, as
 * Deno and Fastly do, requires {@link targetOfRawUrl}: there a header such
 * as `evil/admin?` would change the path.)
 *
 * Returns `undefined` for a request that must get a 400: a URL without a
 * path, such as the `example.com:443` of a `CONNECT`, and a path that
 * `parseRequestTarget` rejects. The runtime may have resolved dot segments
 * already. The canonical form is Bartok's own in either case.
 */
export function targetOfCheckedUrl(url: string): FetchTarget | undefined {
	let scheme: FetchTarget["scheme"];
	let start = 0;

	// Bun gives the target alone when the `Host` header is missing or is no
	// host.
	if (url.charCodeAt(0) !== 47 /* / */) {
		if (url.startsWith("http://")) {
			scheme = "http";
			start = url.indexOf("/", 7);
		} else if (url.startsWith("https://")) {
			scheme = "https";
			start = url.indexOf("/", 8);
		} else {
			return undefined;
		}

		// An origin without a path does not come from a request line.
		if (start === -1) return undefined;
	}

	const parsed = parseRequestTarget(start === 0 ? url : url.slice(start));
	if (!parsed) return undefined;

	return { scheme, path: parsed.path, queryString: parsed.queryString };
}

/**
 * Extracts the path and the query string from a `request.url` that the
 * runtime built by putting the `Host` header in front of the request
 * target, both unchanged, as Deno does. In such a URL, the first slash
 * after the scheme can belong to the header (`Host: evil/admin?`), so the
 * function removes the header by its length.
 *
 * If the URL does not start with the header, the request target was an
 * absolute URL, or the request had no `Host` header and the runtime added
 * its own. The path then starts at the first slash.
 *
 * The returned scheme is always `undefined`. A request target in absolute
 * form becomes the URL itself, with the scheme that the client wrote. If
 * its host is the `Host` header, the URL is identical, character for
 * character, to the URL of an ordinary request on a server with the other
 * scheme. The URL therefore does not show how the server listens.
 *
 * A header with a non-ASCII byte cannot be removed, and is rejected. Deno
 * decodes such a header as UTF-8 for the URL and as Latin-1 for the
 * header, so the URL does not start with the header's value, and the first
 * slash could belong to the header again (`Host: é/admin?`). No host name
 * has such a byte, and a request with an invalid `Host` header must get a
 * 400 (RFC 9112, 3.2).
 *
 * Returns `undefined` for a request that must get a 400, as
 * `targetOfCheckedUrl` does.
 */
export function targetOfRawUrl(
	url: string,
	host: string | null,
): FetchTarget | undefined {
	let start: number;

	if (url.startsWith("http://")) {
		start = 7;
	} else if (url.startsWith("https://")) {
		start = 8;
	} else if (url.startsWith("http+unix://")) {
		// What Deno says for a request that came over a Unix domain socket.
		start = 12;
	} else if (url.startsWith("https+unix://")) {
		start = 13;
	} else {
		return undefined;
	}

	if (host && NOT_ASCII.test(host)) return undefined;

	if (
		host &&
		url.startsWith(host, start) &&
		url.charCodeAt(start + host.length) === 47 /* / */
	) {
		start += host.length;
	} else {
		start = url.indexOf("/", start);
		// An origin without a path does not come from a request line.
		if (start === -1) return undefined;
	}

	const parsed = parseRequestTarget(url.slice(start));
	if (!parsed) return undefined;

	return {
		scheme: undefined,
		path: parsed.path,
		queryString: parsed.queryString,
	};
}

// eslint-disable-next-line no-control-regex
const NOT_ASCII = /[^\x00-\x7f]/;

/**
 * Returns the host of a `request.url`, for a request without a `Host`
 * header, such as a request that a program created rather than a server.
 * Returns an empty string for a URL that is only a path.
 */
export function hostOfUrl(url: string): string {
	if (url.charCodeAt(0) === 47 /* / */) return "";

	const start = url.indexOf("://") + 3;
	const end = url.indexOf("/", start);
	return end === -1 ? url.slice(start) : url.slice(start, end);
}

/**
 * A request of a runtime with the Fetch API. Each adapter extends it with a
 * class of its own, for what only its platform provides: the `adapter`
 * object, the client's address, and the scheme when the URL does not show
 * it.
 */
export abstract class FetchRequest implements BartokRequest {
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

	/** The platform's own request. */
	protected readonly request: Request;

	#owner: RequestOwner;
	#platformLimit: number;
	#consumed = false;
	// Whether the platform's signal was handed out. Until then no error can
	// be its reason, and the signal is not read for one: Deno makes a
	// request's signal when it is first read, which costs every request
	// that does so about 6 µs.
	#signalRead = false;

	/**
	 * @param platformLimit The largest body, in bytes, that the platform
	 * itself accepts, if the adapter knows it. A read whose limit is at least
	 * this size is left to the platform, as is a read without a limit,
	 * because the platform rejects a larger body first.
	 */
	constructor(
		request: Request,
		owner: RequestOwner,
		path: string,
		queryString: string,
		platformLimit = Infinity,
	) {
		this.request = request;
		this.#owner = owner;
		this.#platformLimit = platformLimit;
		this.method = request.method;
		this.path = path;
		this.queryString = queryString;
	}

	abstract readonly adapter: Adapter;
	abstract readonly scheme: "http" | "https";
	abstract readonly remoteAddress: string | null;

	get headers(): RequestHeaders {
		return this.request.headers;
	}

	get rawHost(): string {
		return this.request.headers.get("host") ?? "";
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

	// A runtime without `AbortSignal` has no `signal` on its requests.
	get aborted(): boolean {
		return (this.request.signal as AbortSignal | undefined)?.aborted ?? false;
	}

	get abortSignal(): AbortSignal | undefined {
		this.#signalRead = true;
		return this.request.signal as AbortSignal | undefined;
	}

	get "~abortReason"(): unknown {
		return this.#signalRead
			? (this.request.signal as AbortSignal | undefined)?.reason
			: undefined;
	}

	get bodyUsed(): boolean {
		return this.#consumed || this.request.bodyUsed;
	}

	#consume(): void {
		if (this.#consumed || this.request.bodyUsed) {
			throw new TypeError("Body already used");
		}

		this.#consumed = true;
	}

	get stream(): AsyncIterable<Uint8Array> {
		const body = this.request.body;
		if (body === null) return NO_CHUNKS;

		// Through a reader on every runtime: not every runtime can iterate
		// over a stream, and what a read throws is looked at.
		return chunksOf(body);
	}

	bytes(maxSize: number): Awaitable<Uint8Array> {
		this.#consume();

		const request = this.request;
		const how = NO_BODY_METHODS.has(this.method)
			? NONE
			: howToRead(request, maxSize, this.#platformLimit);

		if (how === NONE) return new Uint8Array();
		if (how === TOO_LARGE) return tooLarge();
		if (how === COUNTING) return this.collect(request.body!, maxSize);

		// Not every runtime has `bytes()`.
		const withBytes = request as { bytes?(): Promise<Uint8Array> };
		return typeof withBytes.bytes === "function"
			? withBytes.bytes().then(undefined, failedRead)
			: request
					.arrayBuffer()
					.then((buffer) => new Uint8Array(buffer), failedRead);
	}

	text(maxSize: number): Awaitable<string> {
		this.#consume();

		const request = this.request;
		const how = NO_BODY_METHODS.has(this.method)
			? NONE
			: howToRead(request, maxSize, this.#platformLimit);

		if (how === NONE) return "";
		if (how === TOO_LARGE) return tooLarge();
		if (how === COUNTING) {
			// As `request.text()` does it: a byte order mark is left out.
			return this.collect(request.body!, maxSize).then((bytes) =>
				new TextDecoder().decode(bytes),
			);
		}

		return request.text().then(undefined, failedRead);
	}

	/**
	 * Reads a body to its end while counting its bytes, and rejects with a
	 * `RangeError` when the body exceeds the limit. For a body without a
	 * usable `Content-Length`. An adapter whose runtime has a faster reader
	 * than a web stream's reader overrides it.
	 */
	protected collect(
		body: ReadableStream<Uint8Array>,
		maxSize: number,
	): Promise<Uint8Array> {
		return collectWithReader(body, maxSize);
	}

	toWebRequest(path?: string): Request {
		// The platform's request has the platform's signal.
		this.#signalRead = true;

		if (path === undefined) {
			// A request without a body can be handed out any number of times.
			if (this.request.body !== null) this.#consume();

			return this.request;
		}

		const host = this.rawHost;
		if (!isValidHost(host)) {
			throw new TypeError("The request has no valid host");
		}

		if (this.request.body !== null) this.#consume();

		// The platform's own request will do when its URL is the one that is
		// asked for, which it is for most requests that keep their path. A
		// second one costs 0.2 µs on Bun and 7.5 µs on Deno.
		const url = this.scheme + "://" + host + path + this.queryString;
		return url === this.request.url
			? this.request
			: new Request(url, this.request);
	}

	waitUntil(promise: Promise<unknown>): void {
		this.keep(
			promise.then(undefined, (error: unknown) => {
				this.reportError(error);
			}),
		);
	}

	/**
	 * Passes a promise that never rejects to the code that waits for a
	 * request's work: by default, the adapter's `waitUntil`, which is shared
	 * by all its requests. An adapter whose platform has a `waitUntil` for
	 * each request overrides it.
	 */
	protected keep(promise: Promise<unknown>): void {
		this.#owner.waitUntil(promise);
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

	get [OWN_WAYS](): RequestOwner["own"] {
		return this.#owner.own;
	}
}

const NO_BODY_METHODS = new Set(["GET", "HEAD", "TRACE"]);

const NO_CHUNKS: AsyncIterable<Uint8Array> = {
	[Symbol.asyncIterator]: () => ({
		next: () => Promise.resolve({ done: true, value: undefined }),
	}),
};

// How a body is to be read.
const NONE = 0; // There is none
const TOO_LARGE = 1; // It says that it is over the limit, and is not read
const RUNTIME = 2; // With the runtime's own reader, which is the fastest
const COUNTING = 3; // Chunk by chunk, counting

// A read without a limit of its own (`0`), or with one that is at least the
// platform's, is left to the runtime's reader at once, without a look at
// the request: the platform's limit is the one that holds then, and the
// platform refuses a larger body by itself.
//
// Otherwise the runtime's reader can still be used when the body has a
// length that is within the limit. A body in chunks has no length to go by
// and is counted while it is read. A request that has both a length and
// chunks is taken for one in chunks: which of the two a runtime believes is
// not something to depend on.
//
// The order is for what is common, a body with a length: that case costs
// two lookups in the headers and does not touch `request.body`, which makes
// a runtime build a stream that nobody wants (0.75 µs on Bun, as much as
// both lookups together).
function howToRead(
	request: Request,
	maxSize: number,
	platformLimit: number,
): number {
	if (maxSize === 0 || maxSize >= platformLimit) return RUNTIME;

	const headers = request.headers;
	const length = headers.get("content-length");

	if (length === null) {
		// Without a length there is no body, or one in chunks.
		return request.body === null ? NONE : COUNTING;
	}

	if (Number(length) > maxSize) return TOO_LARGE;
	if (!headers.has("transfer-encoding")) return length === "0" ? NONE : RUNTIME;

	return COUNTING;
}

function tooLarge(): Promise<never> {
	return Promise.reject(new RangeError("Max size exceeded"));
}

// What a read of the platform's body threw. A `TypeError` says that the
// body cannot be read at all (it was read already, or its stream is
// locked). Anything else says that the body did not arrive whole, and each
// runtime has an error of its own for that: an `AbortError` on Bun, a
// `BadResource` on Deno. One more reaction on the platform's promise costs
// about 20 ns, measured on Bun and on Deno.
function failedRead(error: unknown): never {
	throw error instanceof TypeError ? error : new RequestAbortedError(error);
}

// Reads a body to its end, counting. A body that goes over the limit is
// cancelled and no longer read; the request can still be answered.
async function collectWithReader(
	body: ReadableStream<Uint8Array>,
	maxSize: number,
): Promise<Uint8Array> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;

	for (;;) {
		let result;
		try {
			result = await reader.read();
		} catch (error) {
			failedRead(error);
		}
		const { done, value } = result;
		if (done) break;

		total += value.byteLength;
		if (maxSize && total > maxSize) {
			// Whether the cancelling works out is of no interest to the caller.
			reader.cancel().catch(() => {});
			throw new RangeError("Max size exceeded");
		}

		chunks.push(value);
	}

	if (chunks.length === 1) return chunks[0]!;

	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}

	return bytes;
}

// The chunks of a stream, read through a reader, which is made when the
// first chunk is asked for. Leaving the loop early cancels the stream. No
// generator: `read()` gives what an iterator's `next()` gives, and this is
// as fast as the runtimes' own iteration (measured on Bun and on Deno).
function chunksOf(body: ReadableStream<Uint8Array>): AsyncIterable<Uint8Array> {
	return {
		[Symbol.asyncIterator]() {
			let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
			return {
				next() {
					try {
						reader ??= body.getReader();
					} catch (error) {
						return Promise.reject(error as Error);
					}
					return reader.read().then(undefined, failedRead) as Promise<
						IteratorResult<Uint8Array, undefined>
					>;
				},
				return() {
					// Whether the cancelling works out is of no interest to
					// the caller.
					reader?.cancel().catch(() => {});
					return Promise.resolve({ done: true, value: undefined });
				},
			};
		},
	};
}
