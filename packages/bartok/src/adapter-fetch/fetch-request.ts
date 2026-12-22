import type { Awaitable } from "../composer.ts";
import {
	HANDLER,
	OWN_WAYS,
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
 * Takes the path and the query string out of a `request.url` whose host the
 * runtime has checked: Bun and Cloudflare Workers build the URL from a host
 * that they parsed, so the first slash after the scheme is where the path
 * starts. (A runtime that puts the `Host` header into the URL as it came,
 * as Deno and Fastly do, needs another reading: there a header of
 * `evil/admin?` would move the path.)
 *
 * Returns `undefined` for what must be answered with a 400: a URL without a
 * path, such as the `example.com:443` of a `CONNECT`, and a path that
 * `parseRequestTarget` refuses. The runtime may have resolved dot segments
 * already; the canonical form is Bartok's own in any case.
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
 * Takes the path and the query string out of a `request.url` that the
 * runtime made by putting the `Host` header before the target, each as it
 * came: Deno does. There the first slash after the scheme may be the
 * header's (`Host: evil/admin?`), so the header is what is cut off, by
 * its length.
 *
 * Where the URL does not start with the header, the target was a whole URL
 * by itself, or the request had no `Host` and the runtime put its own in.
 * The path then starts at the first slash.
 *
 * The scheme is never given. A target that is a whole URL is the URL by
 * itself, with the scheme that the client wrote, and when its host is the
 * header's, the URL is to the character what an ordinary request gives on
 * a server of the other scheme. So the URL does not say how the server
 * listens.
 *
 * A header with a byte above ASCII cannot be cut off, and is refused. Deno
 * reads such a header as UTF-8 for the URL and gives it as Latin-1 as a
 * header, so the URL does not start with what the header is here, and the
 * first slash would be the header's again (`Host: é/admin?`). No host has
 * such a byte, and a `Host` that is none is to be answered with a 400
 * (RFC 9112, 3.2).
 *
 * Returns `undefined` for what must be answered with a 400, as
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
 * The host of a `request.url`, for a request that has no `Host` header:
 * one that a program made, and not a server. Empty for a URL that is a
 * path alone.
 */
export function hostOfUrl(url: string): string {
	if (url.charCodeAt(0) === 47 /* / */) return "";

	const start = url.indexOf("://") + 3;
	const end = url.indexOf("/", start);
	return end === -1 ? url.slice(start) : url.slice(start, end);
}

/**
 * A request of a runtime with the Fetch API. An adapter has a class of its
 * own on top of it, for what only its platform knows: its `adapter` object,
 * the address of the client, and the scheme where the URL does not say.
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

	/**
	 * @param platformLimit The largest body that the platform itself lets
	 * through, when the adapter knows it. A read whose own limit is at least
	 * that is left to the platform, as one without a limit is: the platform
	 * refuses a larger body first.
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
		return this.request.signal as AbortSignal | undefined;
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

		// Not every runtime can iterate over a stream.
		return Symbol.asyncIterator in body
			? (body as unknown as AsyncIterable<Uint8Array>)
			: chunksOf(body);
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
			? withBytes.bytes()
			: request.arrayBuffer().then((buffer) => new Uint8Array(buffer));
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

		return request.text();
	}

	/**
	 * Reads a body to its end, counting, and rejects with a `RangeError` when
	 * it goes over the limit. For a body without a length that can be gone
	 * by. An adapter whose runtime has a faster way than a web reader gives
	 * its own.
	 */
	protected collect(
		body: ReadableStream<Uint8Array>,
		maxSize: number,
	): Promise<Uint8Array> {
		return collectWithReader(body, maxSize);
	}

	toWebRequest(path?: string): Request {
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
	 * Hands a promise that never rejects to whoever waits for the work of a
	 * request: the adapter's own `waitUntil`, one for all its requests. An
	 * adapter whose platform has one for each request gives that.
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
		const { done, value } = await reader.read();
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

// The chunks of a stream, for a runtime whose streams cannot be iterated
// over. Leaving the loop early cancels the stream.
async function* chunksOf(
	body: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array, void, undefined> {
	const reader = body.getReader();
	let finished = false;

	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) {
				finished = true;
				return;
			}

			yield value;
		}
	} finally {
		if (!finished) reader.cancel().catch(() => {});
	}
}
