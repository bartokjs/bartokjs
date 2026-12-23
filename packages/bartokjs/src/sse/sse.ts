import type { Awaitable } from "../composer.ts";
import type { HeadersInit } from "../headers.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import {
	BartokResponse,
	RESPONSE,
	TYPED_RESPONSE,
	type SerializedResponse,
	type TypedResponse,
} from "../response.ts";

/** Any response that a handler can return. */
export type AnyResponse = SerializedResponse | TypedResponse;

/** A server-sent event. */
export interface ServerSentEvent {
	/**
	 * ID of the event. A client that reconnects sends the last ID that it
	 * received in the `Last-Event-ID` header. Bartok does not track the IDs,
	 * and handling the header is up to the program.
	 */
	id?: string;
	/**
	 * Name of the event. Without a name, a client treats the event as a
	 * `message` event.
	 */
	event?: string;
	/**
	 * Data of the event. Each of its lines is sent as a separate `data` line.
	 * An event without data is still sent, but a browser's `EventSource`
	 * does not dispatch it. An event that a page should receive needs data,
	 * even an empty string.
	 */
	data?: string;
	/**
	 * Milliseconds that the client should wait before it reconnects after
	 * the connection is lost.
	 */
	retry?: number;
}

/**
 * Options of a `ServerSentEventsSource`. A source has one set of options
 * for all of its connections. The state of a single connection is on its
 * peer.
 */
export interface ServerSentEventsHandler<
	T = undefined,
	Ctx extends BaseContext = BaseContext,
> {
	/**
	 * Called for each request, before the stream exists. Its return value
	 * becomes the peer's `data`. A response that it returns is sent instead
	 * of the stream, such as a 401 for a client that is not allowed to
	 * listen, or a 204 for a client that should stop reconnecting. A client
	 * does not reconnect after a response with a status other than 200.
	 */
	upgrade?(ctx: Ctx): Awaitable<T | AnyResponse>;

	/**
	 * Called when the stream starts to be sent. The events that it sends are
	 * the first that the client receives.
	 */
	open?(peer: ServerSentEventsPeer<T>): void;

	/** Called when the stream ends, whichever side ended it. */
	close?(peer: ServerSentEventsPeer<T>): void;

	/**
	 * Called for each open peer when the server starts to close
	 * (`request.closingSignal`), to send a last event. The peer is closed
	 * when the call is done, also when it throws, and the error is reported.
	 * A stream that starts after the server has begun to close is opened,
	 * gets the same call, and is closed.
	 */
	shutdown?(peer: ServerSentEventsPeer<T>): void | Promise<void>;

	/** Headers for the response, in addition to its own headers. */
	headers?: HeadersInit;

	/**
	 * Bytes that can be buffered for a client that does not read them. A
	 * client that would fall further behind is closed. So a source buffers at
	 * most this many bytes for each client, or a single larger event, which
	 * is accepted when the buffer is empty. By default, 65,536 (64 KiB).
	 */
	maxBufferBytesPerClient?: number;

	/**
	 * Sends a comment to each peer at this interval, in milliseconds, for a
	 * proxy or a server (Bun's) that closes idle connections.
	 */
	pingInterval?: number;
}

/**
 * A single connection: the `data` that `upgrade` returned, and the methods
 * that send to the client.
 */
export interface ServerSentEventsPeer<T = undefined> {
	readonly closed: boolean;
	data: T;

	/**
	 * Sends an event.
	 *
	 * @throws {Error} For an ID or a name with a line break, for an ID with a
	 * NUL, and for a `retry` that is not a non-negative integer.
	 */
	send(event: ServerSentEvent): void;
	/** Sends an event that has only data. */
	sendMessage(message: string): void;
	/**
	 * Sends text as it is. The text must already be in the event stream
	 * format.
	 */
	sendRaw(text: string): void;
	/** Sends a comment, which clients ignore. */
	ping(): void;
	/** Ends the stream. The client still receives what was sent before. */
	close(): void;
}

/** Options of `serverSentEvents()`. */
export interface ServerSentEventsInit {
	/** Headers for the response, in addition to its own headers. */
	headers?: HeadersInit;
	/** See {@link ServerSentEventsHandler.maxBufferBytesPerClient}. */
	maxBufferBytesPerClient?: number;
	/** See {@link ServerSentEventsHandler.pingInterval}. */
	pingInterval?: number;
	/** Called when the stream starts to be sent. */
	onOpen?: (peer: ServerSentEventsPeer) => void;
	/** Called when the stream ends, whichever side ended it. */
	onClose?: (peer: ServerSentEventsPeer) => void;
	/** See {@link ServerSentEventsHandler.shutdown}. */
	onShutdown?: (peer: ServerSentEventsPeer) => void | Promise<void>;
}

/**
 * Events of a single response, as `serverSentEvents()` accepts them: an
 * async iterable, or a function that returns one, such as an async
 * generator function. The function receives a signal that is aborted when
 * the stream ends: the client disconnected, the server started to close,
 * or the events ended.
 */
export type ServerSentEventsIterable =
	| AsyncIterable<ServerSentEvent>
	| ((signal: AbortSignal) => AsyncIterable<ServerSentEvent>);

const encoder = new TextEncoder();
// `:\n\n`, a comment.
const PING = new Uint8Array([0x3a, 0x0a, 0x0a]);
const DONE: IteratorResult<Uint8Array> = { done: true, value: undefined };

const DEFAULT_MAX_BUFFER = 64 * 1024;

/** Returns an event's text, as it is sent. Empty for an empty event. */
function format(event: ServerSentEvent): string {
	const { id, event: name, data, retry } = event;

	// A colon is fine in either: a field's name ends at the first one.
	if (id !== undefined && /[\r\n\0]/.test(id)) {
		throw new Error("An event ID cannot have a line break or a NUL");
	}
	if (name !== undefined && /[\r\n]/.test(name)) {
		throw new Error("An event name cannot have a line break");
	}
	if (retry !== undefined && (!Number.isInteger(retry) || retry < 0)) {
		throw new Error("retry must be a whole number, 0 or more");
	}

	let text = "";
	if (name !== undefined) text += `event: ${name}\n`;
	if (data !== undefined) {
		// The usual case has one line and needs no array.
		text +=
			data.includes("\n") || data.includes("\r")
				? data
						.split(/\r\n|\r|\n/)
						.map((line) => `data: ${line}\n`)
						.join("")
				: `data: ${data}\n`;
	}
	if (id !== undefined) text += `id: ${id}\n`;
	if (retry !== undefined) text += `retry: ${retry}\n`;

	return text && text + "\n";
}

/**
 * A peer, which is also its response's body: an async iterable of the
 * chunks that are buffered for the client, which every adapter can send
 * and cancel.
 *
 * The peer starts when it is first read, which is when the response is
 * being sent. A response that is never sent (a hook replaced it, or the
 * request was a HEAD) leaves nothing behind.
 */
class Peer<T>
	implements ServerSentEventsPeer<T>, AsyncIterableIterator<Uint8Array>
{
	data: T;

	#source: ServerSentEventsSource<T, any>;
	#request: BartokRequest;
	#maxBuffer: number;

	#started = false;
	#closed = false;
	// The chunks that wait, and how many bytes they are.
	#queue: Uint8Array[] = [];
	#bytes = 0;
	// The reader, when it waits for a chunk.
	#waiting: ((result: IteratorResult<Uint8Array>) => void) | undefined;
	#pingTimer: ReturnType<typeof setInterval> | undefined;

	constructor(
		source: ServerSentEventsSource<T, any>,
		request: BartokRequest,
		data: T,
		maxBuffer: number,
	) {
		this.#source = source;
		this.#request = request;
		this.data = data;
		this.#maxBuffer = maxBuffer;
	}

	get closed(): boolean {
		return this.#closed;
	}

	// --- For the program ---

	send(event: ServerSentEvent): void {
		const text = format(event);
		if (text) this.sendRaw(text);
	}

	sendMessage(message: string): void {
		this.send({ data: message });
	}

	sendRaw(text: string): void {
		if (!this.#closed) this["~push"](encoder.encode(text));
	}

	ping(): void {
		// A client that has chunks waiting needs no sign of life, and a ping
		// must never be what fills its buffer.
		if (!this.#closed && this.#bytes === 0) this["~push"](PING);
	}

	close(): void {
		if (this.#closed) return;
		this.#closed = true;

		if (this.#pingTimer !== undefined) clearInterval(this.#pingTimer);
		// What waits in the queue is still read. A reader that waits is told
		// that there is no more.
		const waiting = this.#waiting;
		if (waiting) {
			this.#waiting = undefined;
			waiting(DONE);
		}

		if (this.#started) this.#source["~closed"](this, this.#request);
	}

	// --- For the source ---

	/**
	 * Closing signal of the server that the peer is counted for, once the
	 * peer is open.
	 *
	 * @internal
	 */
	"~server": AbortSignal | undefined = undefined;

	/** @internal */
	"~report"(error: unknown): void {
		this.#request.reportError(error);
	}

	/**
	 * Pushes a chunk to the peer. Other peers can receive the same chunk.
	 *
	 * @internal
	 */
	"~push"(chunk: Uint8Array): void {
		if (this.#closed) return;

		const waiting = this.#waiting;
		if (waiting) {
			this.#waiting = undefined;
			waiting({ done: false, value: chunk });
			return;
		}

		// Behind what waits already. A chunk that nothing waits before is
		// taken whatever its size: the limit is for a client that does not
		// read, and not for how large an event may be.
		if (this.#bytes > 0 && this.#bytes + chunk.byteLength > this.#maxBuffer) {
			// The client does not keep up. What waits for it is dropped with
			// it: it is told nothing more, and connects again if it wants.
			this.#queue = [];
			this.#bytes = 0;
			this.close();
			return;
		}

		this.#queue.push(chunk);
		this.#bytes += chunk.byteLength;
	}

	// --- For the adapter ---

	[Symbol.asyncIterator](): this {
		return this;
	}

	next(): Promise<IteratorResult<Uint8Array>> {
		if (!this.#started && !this.#closed) {
			this.#started = true;
			const interval = this.#source["~opened"](this, this.#request);
			// Not for a peer that `open` closed: its `close()` is over, and
			// found no timer to clear.
			if (interval !== undefined && !this.#closed) {
				this.#pingTimer = setInterval(() => this.ping(), interval);
			}
		}

		const queue = this.#queue;
		if (queue.length === 1) {
			const chunk = queue[0]!;
			this.#queue = [];
			this.#bytes = 0;
			return Promise.resolve({ done: false, value: chunk });
		}

		if (queue.length > 1) {
			// All that waits goes as one chunk: one write for the adapter in
			// place of one for each event.
			const all = new Uint8Array(this.#bytes);
			let offset = 0;
			for (const chunk of queue) {
				all.set(chunk, offset);
				offset += chunk.byteLength;
			}
			this.#queue = [];
			this.#bytes = 0;
			return Promise.resolve({ done: false, value: all });
		}

		if (this.#closed) return Promise.resolve(DONE);

		return new Promise((resolve) => {
			this.#waiting = resolve;
		});
	}

	// The client went away, or nobody is going to read the response.
	return(): Promise<IteratorResult<Uint8Array>> {
		this.#queue = [];
		this.#bytes = 0;
		this.close();
		return Promise.resolve(DONE);
	}
}

/**
 * The body of a response whose events come from an iterable. Unlike a
 * peer, it buffers nothing. It requests an event from the iterable when the
 * client can receive one, so a slow client slows its iterable down, and no
 * event is dropped.
 *
 * Like a peer, it starts when it is first read. A response that is never
 * read has called no function and started no generator.
 */
class Iterated implements AsyncIterableIterator<Uint8Array> {
	#request: BartokRequest;
	#events: ServerSentEventsIterable;
	#interval: number | undefined;

	// Made for a function, which is given its signal. An iterable has none,
	// and runs where there is no `AbortController` (Fastly Compute).
	#controller: AbortController | undefined;
	#iterator: AsyncIterator<ServerSentEvent> | undefined;
	#over = false;
	// The iterator was asked for an event and has not answered.
	#asked = false;
	// The reader, when it waits for a chunk, and the timer of its ping.
	#waiting:
		| {
				resolve: (result: IteratorResult<Uint8Array>) => void;
				reject: (error: unknown) => void;
		  }
		| undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;
	// What the iterator answered when no reader waited, which is when the
	// reader had been given a ping meanwhile.
	#held: Uint8Array | undefined;
	#failure: { error: unknown } | undefined;

	constructor(
		request: BartokRequest,
		events: ServerSentEventsIterable,
		interval: number | undefined,
	) {
		this.#request = request;
		this.#events = events;
		this.#interval = interval;
	}

	[Symbol.asyncIterator](): this {
		return this;
	}

	next(): Promise<IteratorResult<Uint8Array>> {
		const held = this.#held;
		if (held) {
			this.#held = undefined;
			return Promise.resolve({ done: false, value: held });
		}

		const failure = this.#failure;
		if (failure) {
			this.#failure = undefined;
			return Promise.reject(failure.error);
		}

		if (this.#over) return Promise.resolve(DONE);

		if (!this.#iterator) {
			try {
				this.#start();
			} catch (error) {
				this.#close();
				return Promise.reject(error);
			}

			// A server sends the headers of a response with the first of its
			// body, and some adapters make the response when they have that.
			// So the first is a comment, and the client knows that it is
			// connected before there is an event.
			return Promise.resolve(this.#over ? DONE : { done: false, value: PING });
		}

		return new Promise((resolve, reject) => {
			this.#waiting = { resolve, reject };
			if (this.#interval !== undefined) {
				this.#timer = setTimeout(this.#ping, this.#interval);
			}
			if (!this.#asked) this.#ask();
		});
	}

	// The client went away, or nobody is going to read the response.
	return(): Promise<IteratorResult<Uint8Array>> {
		this.#held = undefined;
		const failure = this.#failure;
		if (failure) {
			// Nobody is left to be given it.
			this.#failure = undefined;
			this.#request.reportError(failure.error);
		}

		this.#stop();
		return Promise.resolve(DONE);
	}

	#start(): void {
		const request = this.#request;
		const events = this.#events;
		const iterable =
			typeof events === "function"
				? events((this.#controller = new AbortController()).signal)
				: events;
		this.#iterator = iterable[Symbol.asyncIterator]();

		// Bun closes a connection on which nothing was sent for 10 seconds,
		// unless the request is told otherwise.
		const adapter = request.adapter as {
			name: string;
			server?: { timeout?(request: Request, seconds: number): void };
			request?: Request;
		};
		if (adapter.name === "bun" && adapter.request) {
			adapter.server?.timeout?.(adapter.request, 0);
		}

		const closing = request.closingSignal;
		if (!closing) return;
		if (closing.aborted) {
			// The server began to close while the response was on its way.
			this.#stop();
		} else {
			closing.addEventListener("abort", this.#stop);
		}
	}

	#ask(): void {
		this.#asked = true;
		let answer: Promise<IteratorResult<ServerSentEvent>>;
		try {
			// An iterator that is written by hand may give what is no promise.
			answer = Promise.resolve(this.#iterator!.next());
		} catch (error) {
			answer = Promise.reject(error);
		}
		answer.then(this.#answered, this.#failed);
	}

	#answered = (result: IteratorResult<ServerSentEvent>): void => {
		this.#asked = false;
		// It was told to stop meanwhile: what it still had is not sent.
		if (this.#over) return;

		if (result.done) {
			this.#close();
			this.#give(DONE);
			return;
		}

		let text: string;
		try {
			text = format(result.value);
		} catch (error) {
			// An event that cannot be sent ends the stream as an error of the
			// iterator would, and the iterator is told.
			this.#close();
			this.#tell();
			this.#fail(error);
			return;
		}

		// An event with nothing in it is not sent.
		if (!text) {
			this.#ask();
			return;
		}

		const chunk = encoder.encode(text);
		if (this.#waiting) {
			this.#give({ done: false, value: chunk });
		} else {
			this.#held = chunk;
		}
	};

	#failed = (error: unknown): void => {
		this.#asked = false;
		if (this.#over) {
			this.#late(error);
			return;
		}

		this.#close();
		this.#fail(error);
	};

	// The body fails, which is the adapter's to deal with: the connection
	// breaks and the error is reported, as for any body that is a stream.
	#fail(error: unknown): void {
		const waiting = this.#waiting;
		if (waiting) {
			this.#waiting = undefined;
			waiting.reject(error);
		} else {
			this.#failure = { error };
		}
	}

	#give(result: IteratorResult<Uint8Array>): void {
		const waiting = this.#waiting;
		if (!waiting) return;

		this.#waiting = undefined;
		if (this.#timer !== undefined) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		waiting.resolve(result);
	}

	// Nothing came for as long as the interval: the reader gets a comment,
	// and the iterator goes on being waited for.
	#ping = (): void => {
		this.#timer = undefined;
		this.#give({ done: false, value: PING });
	};

	// The stream is over, whoever ended it.
	#close(): void {
		this.#over = true;
		if (this.#timer !== undefined) {
			clearTimeout(this.#timer);
			this.#timer = undefined;
		}
		this.#request.closingSignal?.removeEventListener("abort", this.#stop);
		this.#controller?.abort();
	}

	// The stream is ended from outside: the client went away, or the server
	// starts to close. The response ends here and now, and does not wait for
	// an iterator that is busy: that one hears of it through the signal, and
	// by `return()` when it next yields.
	#stop = (): void => {
		if (this.#over) return;

		this.#close();
		this.#tell();
		this.#give(DONE);
	};

	// Tells the iterator that no more is wanted, which runs the `finally`
	// blocks of a generator.
	#tell(): void {
		// Before the start there is no iterator. A generator that was given
		// as it is can be finished all the same, which runs none of its code;
		// an iterable that is no iterator has not begun anything.
		const iterator =
			this.#iterator ??
			(this.#events as Partial<AsyncIterator<ServerSentEvent>>);
		if (typeof iterator.return !== "function") return;

		let told: Promise<unknown>;
		try {
			told = Promise.resolve(iterator.return());
		} catch (error) {
			told = Promise.reject(error);
		}
		told.catch(this.#late);
	}

	// What the iterator throws once it was told to stop. An error of an
	// abort is how most of what takes a signal stops, and is none of ours.
	#late = (error: unknown): void => {
		if ((error as { name?: unknown } | null)?.name === "AbortError") return;
		this.#request.reportError(error);
	};
}

// A response that is an event stream of the given body.
function eventStream(
	body: AsyncIterable<Uint8Array>,
	init: HeadersInit | undefined,
): BartokResponse<200> {
	const response = new BartokResponse<200>(body, { headers: init });
	const headers = response.headers;
	if (!headers.has("content-type")) {
		headers.set("content-type", "text/event-stream");
	}
	// `no-transform` is for what compresses on the way, a middleware or a
	// proxy: it would keep events until it has enough of them to send.
	if (!headers.has("cache-control")) {
		headers.set("cache-control", "no-cache, no-transform");
	}
	// nginx holds a response back where it speaks HTTP/1.0 to the server,
	// its default before 1.29.7: nothing reaches the client until the
	// stream ends. This tells it not to, and means nothing to anything else.
	if (!headers.has("x-accel-buffering")) {
		headers.set("x-accel-buffering", "no");
	}

	return response;
}

/**
 * A source of server-sent events for any number of clients:
 *
 * ```ts
 * const events = new ServerSentEventsSource({
 * 	open(peer) {
 * 		peer.sendMessage("welcome");
 * 	},
 * });
 *
 * app.get("/events", events.handler);
 *
 * events.broadcast({ event: "tick", data: String(Date.now()) });
 * ```
 *
 * `T` is the type of a peer's `data`, which `upgrade` returns. `Ctx`
 * declares what `upgrade` needs from the context. A route whose context has
 * at least that can use the source.
 */
export class ServerSentEventsSource<
	T = undefined,
	Ctx extends BaseContext = BaseContext,
> {
	readonly #handler: ServerSentEventsHandler<T, Ctx>;
	readonly #peers = new Set<Peer<T>>();
	// The signals that say that a server closes, each with the listener
	// that is on it and the number of open peers that it is for.
	readonly #servers = new Map<
		AbortSignal,
		{ listener: () => void; peers: number }
	>();

	constructor(handler: ServerSentEventsHandler<T, Ctx> = {}) {
		this.#handler = handler;
	}

	/** The source as a route handler: `app.get("/events", s.handler)`. */
	readonly handler = (ctx: Ctx): Awaitable<AnyResponse> => this.respond(ctx);

	/**
	 * Open peers. To send to all of them, use `broadcast()`, which iterates
	 * over a copy, so a peer that closes in the meantime does not affect it.
	 */
	get peers(): ReadonlySet<ServerSentEventsPeer<T>> {
		return this.#peers;
	}

	/**
	 * Sends an event to every open peer, or to the peers that `filter`
	 * accepts. The event is encoded once for all of them.
	 */
	broadcast(
		event: ServerSentEvent,
		filter?: (peer: ServerSentEventsPeer<T>) => boolean,
	): void {
		const text = format(event);
		if (!text || this.#peers.size === 0) return;

		const chunk = encoder.encode(text);
		// A copy: a peer that is closed by this leaves the set.
		for (const peer of [...this.#peers]) {
			if (!filter || filter(peer)) peer["~push"](chunk);
		}
	}

	/**
	 * Returns the response for a request: the stream, or the response that
	 * `upgrade` returned instead.
	 */
	respond(ctx: Ctx): Awaitable<AnyResponse> {
		const upgrade = this.#handler.upgrade;
		if (!upgrade) return this.#stream(ctx.request, undefined as T);

		const result = upgrade(ctx);
		// Whatever has a `then` is waited for, as in the run.
		return typeof (result as { then?: unknown } | null | undefined)?.then ===
			"function"
			? Promise.resolve(result).then((data) => this.#answer(ctx.request, data))
			: this.#answer(ctx.request, result as Awaited<typeof result>);
	}

	#answer(request: BartokRequest, data: T | AnyResponse): AnyResponse {
		return isResponse(data) ? data : this.#stream(request, data);
	}

	#stream(request: BartokRequest, data: T): BartokResponse<200> {
		const handler = this.#handler;
		const peer = new Peer<T>(
			this,
			request,
			data,
			handler.maxBufferBytesPerClient ?? DEFAULT_MAX_BUFFER,
		);

		return eventStream(peer, handler.headers);
	}

	/**
	 * Called when a peer's stream starts to be sent. Returns the interval of
	 * its pings.
	 *
	 * @internal
	 */
	"~opened"(peer: Peer<T>, request: BartokRequest): number | undefined {
		this.#peers.add(peer);

		const signal = request.closingSignal;
		// A signal that is aborted does not tell again: see below.
		if (signal && !signal.aborted) {
			let server = this.#servers.get(signal);
			if (!server) {
				// One listener for all the peers of a server, and none while
				// there is no peer: a signal lives as long as its server.
				const listener = () => this.#shutdown(signal);
				signal.addEventListener("abort", listener);
				server = { listener, peers: 0 };
				this.#servers.set(signal, server);
			}
			server.peers++;
			peer["~server"] = signal;
		}

		// Bun closes a connection on which nothing was sent for 10 seconds,
		// unless the request is told otherwise.
		const adapter = request.adapter as {
			name: string;
			server?: { timeout?(request: Request, seconds: number): void };
			request?: Request;
		};
		if (adapter.name === "bun" && adapter.request) {
			adapter.server?.timeout?.(adapter.request, 0);
		}

		try {
			this.#handler.open?.(peer);
		} catch (error) {
			// The response is on its way: there is nobody to throw to.
			request.reportError(error);
			peer.close();
		}

		// A server sends the headers of a response with the first of its
		// body. If `open` sent nothing, a comment does it, so that the
		// client knows from the start that it is connected.
		peer.ping();

		// The server began to close before the stream started, while
		// `upgrade` was waited for or the response was on its way. Nothing
		// will tell this peer, so it gets its last word now: a server that
		// closes does not wait for a client to leave.
		if (signal?.aborted && !peer.closed) this.#last(peer);

		return this.#handler.pingInterval;
	}

	/**
	 * Called when a peer that was open is closed.
	 *
	 * @internal
	 */
	"~closed"(peer: Peer<T>, request: BartokRequest): void {
		this.#peers.delete(peer);

		const signal = peer["~server"];
		const server = signal && this.#servers.get(signal);
		if (server && --server.peers === 0) {
			signal.removeEventListener("abort", server.listener);
			this.#servers.delete(signal);
		}

		try {
			this.#handler.close?.(peer);
		} catch (error) {
			request.reportError(error);
		}
	}

	// A server starts to close: each of its peers gets its last word.
	#shutdown(signal: AbortSignal): void {
		for (const peer of [...this.#peers]) {
			if (peer["~server"] === signal) this.#last(peer);
		}
	}

	// The last word of a peer whose server closes, and its end.
	#last(peer: Peer<T>): void {
		const shutdown = this.#handler.shutdown;
		if (!shutdown) {
			peer.close();
			return;
		}

		// In an async function, so that what it throws is a rejection too.
		void (async () => shutdown(peer))()
			.catch((error: unknown) => {
				peer["~report"](error);
			})
			.finally(() => {
				peer.close();
			});
	}
}

function isResponse(value: unknown): value is AnyResponse {
	return (
		value instanceof Response ||
		(typeof value === "object" &&
			value !== null &&
			((value as { [RESPONSE]?: true })[RESPONSE] === true ||
				(value as { [TYPED_RESPONSE]?: true })[TYPED_RESPONSE] === true))
	);
}

/**
 * Creates a response that is a stream of server-sent events, for a single
 * request:
 *
 * ```ts
 * app.get("/clock", ({ request }) => {
 * 	let timer: ReturnType<typeof setInterval>;
 * 	return serverSentEvents(request, {
 * 		onOpen(peer) {
 * 			timer = setInterval(() => peer.sendMessage(String(Date.now())), 1000);
 * 		},
 * 		onClose() {
 * 			clearInterval(timer);
 * 		},
 * 	});
 * });
 * ```
 *
 * Or with the events of an async generator, which advances when the client
 * has received the previous event:
 *
 * ```ts
 * app.get("/clock", ({ request }) =>
 * 	serverSentEvents(request, async function* (signal) {
 * 		while (!signal.aborted) {
 * 			yield { data: String(Date.now()) };
 * 			await sleep(1000, undefined, { signal });
 * 		}
 * 	}),
 * );
 * ```
 *
 * The signal is aborted when the stream ends. When the client disconnects
 * or the server starts to close, the response ends immediately, and the
 * generator's `return()` is called, which runs its `finally` blocks. That
 * happens immediately if the generator is suspended at a `yield`, and at
 * its next `yield` otherwise. The signal lets the generator cancel what it
 * awaits in the meantime. When the generator finishes, the response ends,
 * and the client reconnects. A response with a status other than 200 stops
 * the client from reconnecting. An error that the generator throws breaks
 * the connection and is reported.
 *
 * For events that go to many clients, see {@link ServerSentEventsSource}.
 */
export function serverSentEvents(
	request: BartokRequest,
	events: ServerSentEventsIterable,
	options?: Pick<ServerSentEventsInit, "headers" | "pingInterval">,
): SerializedResponse;
export function serverSentEvents(
	request: BartokRequest,
	options?: ServerSentEventsInit,
): SerializedResponse;
export function serverSentEvents(
	request: BartokRequest,
	second: ServerSentEventsIterable | ServerSentEventsInit = {},
	third: Pick<ServerSentEventsInit, "headers" | "pingInterval"> = {},
): SerializedResponse {
	if (typeof second === "function" || Symbol.asyncIterator in second) {
		return eventStream(
			new Iterated(request, second, third.pingInterval),
			third.headers,
		);
	}

	const options = second;
	const source = new ServerSentEventsSource({
		open: options.onOpen,
		close: options.onClose,
		shutdown: options.onShutdown,
		headers: options.headers,
		maxBufferBytesPerClient: options.maxBufferBytesPerClient,
		pingInterval: options.pingInterval,
	});

	return source.respond({ request }) as SerializedResponse;
}
