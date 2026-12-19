import { Buffer } from "node:buffer";
import type { Awaitable } from "../composer.ts";
import { isValidHost, parseRewriteTarget } from "../request-target.ts";
import {
	clientAddress,
	HANDLER,
	type BartokRequest,
	type RequestHeaders,
	type RequestOwner,
} from "../request.ts";
import type {
	LambdaContext,
	LambdaEvent,
	LambdaResponseStream,
} from "./lambda-event.ts";

/** What a request of this adapter has as its `adapter`. */
export interface AwsLambdaAdapter {
	readonly name: "aws-lambda";
	/** The event that the function was invoked with. */
	readonly event: LambdaEvent;
	/** What the function was given beside the event. */
	readonly context: LambdaContext;
	/**
	 * The stream of a function with a streamed response, and `undefined`
	 * otherwise. Writing to it takes the response away from Bartok, which
	 * will still try to write its own.
	 */
	readonly responseStream: LambdaResponseStream | undefined;
}

// By the package's name: see the note in the Node adapter.
declare module "bartokjs" {
	interface Adapters {
		"aws-lambda": AwsLambdaAdapter;
	}
}

// For the handlers, which are in a module of their own: set from inside
// the class, which alone can reach its private fields. Not part of the
// package's interface.

/**
 * What the request was given with `waitUntil()`, as one promise that never
 * rejects, or `undefined` when it was given nothing. What is given while
 * it is waited for is waited for as well.
 */
export let settled: (request: LambdaRequest) => Promise<void> | undefined;

/**
 * A request made of an event of payload format 2.0, which is in memory:
 * nothing of it is read from a connection.
 */
/**
 * What the handler has for all its requests: where their errors go, and the
 * handler itself. A request waits for its own work, so there is no
 * `waitUntil` here.
 */
export type LambdaOwner = Pick<RequestOwner, "reportError" | "handler">;

export class LambdaRequest implements BartokRequest {
	static {
		settled = (request) => {
			const pending = request.#pending;
			return pending ? waitFor(pending) : undefined;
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

	#event: LambdaEvent;
	#context: LambdaContext;
	#responseStream: LambdaResponseStream | undefined;
	#owner: LambdaOwner;
	#headers: LambdaRequestHeaders | undefined;
	#adapter: AwsLambdaAdapter | undefined;
	#pending: Promise<unknown>[] | undefined;
	#consumed = false;

	constructor(
		event: LambdaEvent,
		context: LambdaContext,
		responseStream: LambdaResponseStream | undefined,
		owner: LambdaOwner,
		path: string,
		queryString: string,
	) {
		this.#event = event;
		this.#context = context;
		this.#responseStream = responseStream;
		this.#owner = owner;
		this.method = event.requestContext.http.method;
		this.path = path;
		this.queryString = queryString;
	}

	// Made when it is first asked for: most requests never look.
	get adapter(): AwsLambdaAdapter {
		return (this.#adapter ??= {
			name: "aws-lambda",
			event: this.#event,
			context: this.#context,
			responseStream: this.#responseStream,
		});
	}

	get headers(): RequestHeaders {
		return (this.#headers ??= new LambdaRequestHeaders(this.#event));
	}

	// The three are accessors: behind a proxy a class on top of this one
	// says what the proxy says.

	// A function URL and an HTTP API take nothing but HTTPS.
	get scheme(): "http" | "https" {
		return "https";
	}

	get rawHost(): string {
		const host = this.#event.headers.host;
		return typeof host === "string"
			? host
			: (this.#event.requestContext.domainName ?? "");
	}

	get remoteAddress(): string | null {
		const address = this.#event.requestContext.http.sourceIp;
		return address ? clientAddress(address) : null;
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

	// Nothing tells a function of a client that goes away.
	get aborted(): boolean {
		return false;
	}

	get abortSignal(): undefined {
		return undefined;
	}

	// Nor of an environment that is about to be taken down.
	get closingSignal(): undefined {
		return undefined;
	}

	get bodyUsed(): boolean {
		return this.#consumed;
	}

	#consume(): void {
		if (this.#consumed) throw new TypeError("Body already used");
		this.#consumed = true;
	}

	// The body as it is in the event, or `undefined` for a request that has
	// none, and for a method that has none whatever the event says.
	#body(): string | undefined {
		const body = this.#event.body;
		return body && !NO_BODY_METHODS.has(this.method) ? body : undefined;
	}

	// The body is whole and in memory when the function is invoked, so the
	// limit is not about what is read: it is held for what the app is given
	// to work on, as it is where a body is read from a connection.
	#bytes(body: string, maxSize: number): Buffer {
		const encoded = this.#event.isBase64Encoded === true;

		// What cannot be within the limit is not decoded to find that out:
		// four characters of base64 are three bytes, and a character of a
		// text is at least one.
		if (
			maxSize &&
			(encoded ? (body.length * 3) / 4 - 2 : body.length) > maxSize
		) {
			throw new RangeError("Max size exceeded");
		}

		const bytes = Buffer.from(body, encoded ? "base64" : "utf-8");
		if (maxSize && bytes.byteLength > maxSize) {
			throw new RangeError("Max size exceeded");
		}

		return bytes;
	}

	get stream(): AsyncIterable<Uint8Array> {
		return {
			[Symbol.asyncIterator]: () => {
				this.#consume();
				const body = this.#body();
				return chunkOf(body === undefined ? undefined : this.#bytes(body, 0));
			},
		};
	}

	bytes(maxSize: number): Awaitable<Uint8Array> {
		this.#consume();
		const body = this.#body();
		if (body === undefined) return new Uint8Array();

		const bytes = this.#bytes(body, maxSize);
		return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	text(maxSize: number): Awaitable<string> {
		this.#consume();
		const body = this.#body();
		if (body === undefined) return "";

		if (this.#event.isBase64Encoded === true) {
			const bytes = this.#bytes(body, maxSize);
			// As the decoder of the Fetch API does it, and so as `text()` of
			// the other adapters: a byte order mark is left out.
			return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
				? bytes.toString("utf-8", 3)
				: bytes.toString("utf-8");
		}

		// The platform has decoded it: the string of the event is the text.
		// It is measured only when its length does not settle the limit, a
		// character being one byte to three.
		if (
			maxSize &&
			(body.length > maxSize ||
				(body.length * 3 > maxSize && Buffer.byteLength(body) > maxSize))
		) {
			throw new RangeError("Max size exceeded");
		}

		return body.charCodeAt(0) === 0xfeff ? body.slice(1) : body;
	}

	toWebRequest(path: string = this.path): Request {
		const host = this.rawHost;
		if (!isValidHost(host)) {
			throw new TypeError("The request has no valid host");
		}

		const url = this.scheme + "://" + host + path + this.queryString;

		// As bytes, also when it is a text: a `Request` that is given a
		// string says a content type of its own for it.
		let body: Uint8Array | null = null;
		if (!NO_BODY_METHODS.has(this.method)) {
			this.#consume();
			const raw = this.#body();
			if (raw !== undefined) body = this.#bytes(raw, 0);
		}

		return new Request(url, {
			method: this.method,
			headers: [...this.headers],
			body,
		});
	}

	// What is waited for is settled by the handler, when the response is
	// made, or sent: a function is stopped when it returns.
	waitUntil(promise: Promise<unknown>): void {
		(this.#pending ??= []).push(
			promise.then(undefined, (error: unknown) => {
				try {
					this.reportError(error);
				} catch {
					// Nothing sensible is left to do with an error from the
					// reporter.
				}
			}),
		);
	}

	reportError(error: unknown): void {
		this.#owner.reportError(error, this);
	}

	get [HANDLER](): RequestOwner["handler"] {
		return this.#owner.handler;
	}
}

const NO_BODY_METHODS = new Set(["GET", "HEAD", "TRACE"]);

async function waitFor(pending: Promise<unknown>[]): Promise<void> {
	// By index, and not all at once: the list may grow while this waits.
	for (let i = 0; i < pending.length; i++) await pending[i];
}

async function* chunkOf(
	bytes: Uint8Array | undefined,
): AsyncGenerator<Uint8Array, void, undefined> {
	if (bytes !== undefined && bytes.byteLength > 0) yield bytes;
}

/**
 * The headers of an event, read from its own object, which has the names
 * in lower case and a header that came more than once joined with commas.
 *
 * The cookies of a request are in a field of their own, and an HTTP API
 * leaves the `Cookie` header out of the headers: it is made of them here.
 *
 * The object is a plain one, so it also answers to the names of what every
 * object has, `constructor` and `__proto__`, with what is no header: a
 * header is a string.
 */
export class LambdaRequestHeaders implements RequestHeaders {
	#headers: Record<string, string | undefined>;
	#cookie: string | undefined;

	constructor(event: LambdaEvent) {
		this.#headers = event.headers;

		const cookies = event.cookies;
		if (
			typeof this.#headers.cookie !== "string" &&
			cookies !== undefined &&
			cookies.length > 0
		) {
			this.#cookie = cookies.join("; ");
		}
	}

	get(name: string): string | null {
		const lower = name.toLowerCase();
		const value = this.#headers[lower];
		if (typeof value === "string") return value;

		return lower === "cookie" && this.#cookie !== undefined
			? this.#cookie
			: null;
	}

	has(name: string): boolean {
		return this.get(name) !== null;
	}

	forEach(
		callback: (value: string, name: string, headers: this) => void,
	): void {
		for (const [name, value] of this.entries()) {
			callback(value, name, this);
		}
	}

	*keys(): IterableIterator<string> {
		for (const [name] of this.entries()) yield name;
	}

	*values(): IterableIterator<string> {
		for (const [, value] of this.entries()) yield value;
	}

	*entries(): IterableIterator<[string, string]> {
		for (const name in this.#headers) {
			const value = this.#headers[name];
			if (typeof value === "string") yield [name, value];
		}

		if (this.#cookie !== undefined) yield ["cookie", this.#cookie];
	}

	[Symbol.iterator](): IterableIterator<[string, string]> {
		return this.entries();
	}
}
