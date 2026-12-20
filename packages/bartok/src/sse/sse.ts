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
	 * The ID of the event. A client that connects again says the last one
	 * that it saw in the `Last-Event-ID` header; nothing here keeps track of
	 * that, and honoring it is up to the program.
	 */
	id?: string;
	/** The name of the event: without one a client takes it as `message`. */
	event?: string;
	/**
	 * The data. Each of its lines is sent as a line of its own. An event
	 * without data is sent, and a browser's `EventSource` gives it to nobody:
	 * what a page is to see has data, if only an empty text.
	 */
	data?: string;
	/**
	 * How many milliseconds the client should wait before it connects again
	 * after the connection is lost.
	 */
	retry?: number;
}

/**
 * What a source of server-sent events is made of. There is one for all the
 * connections; what belongs to one connection is on its peer.
 */
export interface ServerSentEventsHandler<
	T = undefined,
	Ctx extends BaseContext = BaseContext,
> {
	/**
	 * Called for each request, before there is a stream. What it returns is
	 * the peer's `data`, unless it is a response, which is then the answer:
	 * a 401 for a client that may not listen, a 204 for one that should stop
	 * asking. A client does not connect again after an answer that is not a
	 * 200.
	 */
	upgrade?(ctx: Ctx): Awaitable<T | AnyResponse>;

	/**
	 * Called when the stream starts to be sent. What it sends is the first
	 * that the client gets.
	 */
	open?(peer: ServerSentEventsPeer<T>): void;

	/** Called when the stream is over, whichever side ended it. */
	close?(peer: ServerSentEventsPeer<T>): void;

	/**
	 * Called for each open peer when the server starts to close
	 * (`request.closingSignal`), for a last event. The peer is closed when
	 * this is done, also when it throws: the error is reported. A stream
	 * that starts when the server has begun to close is opened, gets this,
	 * and is closed.
	 */
	shutdown?(peer: ServerSentEventsPeer<T>): void | Promise<void>;

	/** Headers for the response, beside the ones that it has by itself. */
	headers?: HeadersInit;

	/**
	 * How many bytes may wait for one client that does not read them. A
	 * client that would be further behind is closed, so the most that a
	 * source holds for each client is this, or one event that is larger,
	 * which is taken when nothing waits before it. The default is 65,536
	 * (64 KiB).
	 */
	maxBufferBytesPerClient?: number;

	/**
	 * Sends a comment to each peer this often, in milliseconds, for what
	 * closes a connection that is silent for long: a proxy, or Bun's server.
	 */
	pingInterval?: number;
}

/** One connection: the `data` that `upgrade` gave, and what sends to it. */
export interface ServerSentEventsPeer<T = undefined> {
	readonly closed: boolean;
	data: T;

	/**
	 * Sends an event.
	 *
	 * @throws {Error} For an ID or a name with a line break in it, for an ID
	 * with a NUL, and for a `retry` that is not a whole number from 0.
	 */
	send(event: ServerSentEvent): void;
	/** Sends an event that has data and nothing else. */
	sendMessage(message: string): void;
	/** Sends text as it is: it has to be in the format itself. */
	sendRaw(text: string): void;
	/** Sends a comment, which a client ignores. */
	ping(): void;
	/** Ends the stream. What was sent before still reaches the client. */
	close(): void;
}

/** The options of `serverSentEvents()`. */
export interface ServerSentEventsInit {
	/** Headers for the response, beside the ones that it has by itself. */
	headers?: HeadersInit;
	/** See {@link ServerSentEventsHandler.maxBufferBytesPerClient}. */
	maxBufferBytesPerClient?: number;
	/** See {@link ServerSentEventsHandler.pingInterval}. */
	pingInterval?: number;
	/** Called when the stream starts to be sent. */
	onOpen?: (peer: ServerSentEventsPeer) => void;
	/** Called when the stream is over, whichever side ended it. */
	onClose?: (peer: ServerSentEventsPeer) => void;
	/** See {@link ServerSentEventsHandler.shutdown}. */
	onShutdown?: (peer: ServerSentEventsPeer) => void | Promise<void>;
}

/**
 * The events of one response, as `serverSentEvents()` takes them: an async
 * iterable, or a function that makes one, which an async generator function
 * is. The function is given a signal that is aborted when the stream is
 * over: the client went away, the server started to close, or the events
 * ended.
 */
export type ServerSentEventsIterable =
	| AsyncIterable<ServerSentEvent>
	| ((signal: AbortSignal) => AsyncIterable<ServerSentEvent>);

const encoder = new TextEncoder();
// `:\n\n`, a comment.
const PING = new Uint8Array([0x3a, 0x0a, 0x0a]);
const DONE: IteratorResult<Uint8Array> = { done: true, value: undefined };

const DEFAULT_MAX_BUFFER = 64 * 1024;

/** The text of an event, as it is sent. Empty for an event with nothing. */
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
 * A peer, which is also the body of its response: an async iterable of
 * the chunks that wait for the client, which every adapter knows how to
 * send and how to give up on.
 *
 * It starts when it is first read, which is when the response is being
 * sent. A response that never gets that far (a hook put another in its
 * place, the request was a HEAD) leaves nothing behind.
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
	 * The signal of the server that the peer is counted for, once it is open.
	 *
	 * @internal
	 */
	"~server": AbortSignal | undefined = undefined;

	/** @internal */
	"~report"(error: unknown): void {
		this.#request.reportError(error);
	}

	/**
	 * Gives the peer a chunk, which may be one that other peers are given
	 * too.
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
 * The body of a response whose events come from an iterable. Unlike a peer
 * it holds nothing: the iterable is asked for an event when the client can
 * take one, so a client that is slow slows its iterable down, and nothing
 * is dropped.
 *
 * Like a peer it starts when it is first read: a response that nobody
 * reads has called no function and started no generator.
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
 * `T` is the type of a peer's `data`, which `upgrade` returns. `Ctx` is
 * what `upgrade` needs of the context: a route whose context has at least
 * that can use the source.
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

	/** The source as the handler of a route: `app.get("/events", s.handler)`. */
	readonly handler = (ctx: Ctx): Awaitable<AnyResponse> => this.respond(ctx);

	/**
	 * The peers that are open. To send to all of them, `broadcast` is better:
	 * it is not disturbed by a peer that closes meanwhile.
	 */
	get peers(): ReadonlySet<ServerSentEventsPeer<T>> {
		return this.#peers;
	}

	/**
	 * Sends an event to every open peer, or to those that `filter` lets
	 * through. The event is made into bytes once for all of them.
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
	 * The response for a request: the stream, or what `upgrade` answered in
	 * its place.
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
	 * A peer's stream starts to be sent. Gives the interval of its pings.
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
	 * A peer that was open is closed.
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
 * A response that is a stream of server-sent events, for one request:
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
 * Or the events of an async generator, which is asked for the next when
 * the client has taken the last:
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
 * The signal is aborted when the stream is over. When the client goes away
 * or the server starts to close, the response ends at once and the
 * generator is told with `return()`, so its `finally` blocks run: at
 * once when it waits at a `yield`, and when it next yields otherwise,
 * which the signal is there to bring about. When the generator ends, so
 * does the response, and a client connects again: an answer that is not a
 * 200 is what stops it. What the generator throws breaks the connection
 * and is reported.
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
