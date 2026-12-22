// The source and its peers by themselves: a request that is an object, and
// a body that the tests read as an adapter would. What the adapters and
// the servers do with such a body is in `sse-serve.test.ts`.
import { describe, expect, test, vi } from "vitest";
import { bartok } from "../http.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import { BartokResponse, json, text } from "../response.ts";
import {
	ServerSentEventsSource,
	serverSentEvents,
	type AnyResponse,
	type ServerSentEventsIterable,
	type ServerSentEventsPeer,
} from "./sse.ts";

interface FakeRequest {
	method: string;
	path: string;
	headers: Headers;
	adapter: { name: string; [key: string]: unknown };
	closingSignal: AbortSignal | undefined;
	reported: unknown[];
	reportError(error: unknown): void;
}

function fakeRequest(
	init: Partial<Pick<FakeRequest, "adapter" | "closingSignal">> & {
		headers?: Record<string, string>;
	} = {},
): FakeRequest {
	const reported: unknown[] = [];
	return {
		method: "GET",
		path: "/events",
		headers: new Headers(init.headers),
		adapter: init.adapter ?? { name: "test" },
		closingSignal: init.closingSignal,
		reported,
		reportError: (error) => reported.push(error),
	};
}

const ctxOf = (request: FakeRequest): BaseContext => ({
	request: request as unknown as BartokRequest,
});

// The response of a source for a request, which has to be a stream.
async function open(
	source: ServerSentEventsSource<any, any>,
	request = fakeRequest(),
	extra: object = {},
): Promise<Reader> {
	const response = await source.respond({ ...ctxOf(request), ...extra });
	return new Reader(response);
}

// Reads the body of a response as an adapter does: one chunk at a time.
class Reader {
	readonly response: BartokResponse;
	readonly #iterator: AsyncIterator<Uint8Array>;

	constructor(response: AnyResponse) {
		expect(response).toBeInstanceOf(BartokResponse);
		this.response = response as BartokResponse;
		this.#iterator = (this.response.body as AsyncIterable<Uint8Array>)[
			Symbol.asyncIterator
		]();
	}

	// A peer whose `open` sent nothing starts with a comment. The tests
	// are not about that one, but for the one that is.
	#atStart = true;

	async #next(): Promise<IteratorResult<Uint8Array>> {
		const result = await this.#iterator.next();
		if (this.#atStart) {
			this.#atStart = false;
			if (!result.done && new TextDecoder().decode(result.value) === ":\n\n") {
				return this.#iterator.next();
			}
		}
		return result;
	}

	/** The next chunk as text, or `null` at the end. */
	async read(): Promise<string | null> {
		const { done, value } = await this.#next();
		return done ? null : new TextDecoder().decode(value);
	}

	/** The next chunk, also when it is the comment at the start. */
	async readRaw(): Promise<string | null> {
		this.#atStart = false;
		return this.read();
	}

	/** Reads until nothing waits anymore, without waiting for more. */
	async readWaiting(): Promise<string> {
		let all = "";
		for (;;) {
			const next = this.#next();
			const result = await Promise.race([
				next,
				new Promise<"nothing">((resolve) =>
					setTimeout(() => resolve("nothing"), 5),
				),
			]);
			if (result === "nothing") {
				// The read that is still waiting is given up, as when a
				// client goes away. So this ends the stream.
				throw new Error("readWaiting() found a stream with nothing waiting");
			}
			if (result.done) return all;
			all += new TextDecoder().decode(result.value);
		}
	}

	/** What a client that goes away does. */
	async cancel(): Promise<void> {
		await this.#iterator.return!();
	}
}

describe("the response", () => {
	test("is an event stream that is not cached, and that nginx is not to hold back", async () => {
		const { response } = await open(new ServerSentEventsSource());

		expect(response.status).toBe(200);
		expect(Object.fromEntries(response.headers)).toEqual({
			"content-type": "text/event-stream",
			"cache-control": "no-cache, no-transform",
			"x-accel-buffering": "no",
		});
	});

	test("has the headers of the source, which win", async () => {
		const source = new ServerSentEventsSource({
			headers: {
				"x-accel-buffering": "yes",
				"cache-control": "no-store",
				"x-one": "1",
			},
		});
		const { response } = await open(source);

		expect(Object.fromEntries(response.headers)).toEqual({
			"content-type": "text/event-stream",
			"cache-control": "no-store",
			"x-accel-buffering": "yes",
			"x-one": "1",
		});
	});
});

describe("an event", () => {
	async function sent(send: (peer: ServerSentEventsPeer) => void) {
		const source = new ServerSentEventsSource({
			open(peer) {
				send(peer);
				peer.close();
			},
		});
		return (await open(source)).readWaiting();
	}

	test("with data alone", async () => {
		expect(await sent((peer) => peer.sendMessage("hello"))).toBe(
			"data: hello\n\n",
		);
	});

	test("with everything", async () => {
		expect(
			await sent((peer) =>
				peer.send({ event: "tick", data: "1", id: "a", retry: 5000 }),
			),
		).toBe("event: tick\ndata: 1\nid: a\nretry: 5000\n\n");
	});

	test("with a name alone", async () => {
		expect(await sent((peer) => peer.send({ event: "done" }))).toBe(
			"event: done\n\n",
		);
	});

	test("with nothing is not sent", async () => {
		expect(await sent((peer) => peer.send({}))).toBe("");
	});

	test("with empty data has a data line", async () => {
		expect(await sent((peer) => peer.send({ data: "" }))).toBe("data: \n\n");
	});

	test.each([
		["\\n", "a\nb\n\nc"],
		["\\r\\n", "a\r\nb\r\n\r\nc"],
		["\\r", "a\rb\r\rc"],
	])("data with %s is a line for each of its lines", async (_name, data) => {
		expect(await sent((peer) => peer.send({ data }))).toBe(
			"data: a\ndata: b\ndata: \ndata: c\n\n",
		);
	});

	test("a line separator that is not one for the format stays in its line", async () => {
		expect(await sent((peer) => peer.send({ data: "a\u2028b" }))).toBe(
			"data: a\u2028b\n\n",
		);
	});

	test("a colon is fine in an ID and in a name", async () => {
		expect(
			await sent((peer) => peer.send({ event: "user:joined", id: "urn:1" })),
		).toBe("event: user:joined\nid: urn:1\n\n");
	});

	test.each([
		["an ID with a line break", { id: "a\nb" }],
		["an ID with a carriage return", { id: "a\rb" }],
		["an ID with a NUL", { id: "a\0b" }],
		["a name with a line break", { event: "a\nb" }],
		["a retry that is not whole", { retry: 1.5 }],
		["a retry below 0", { retry: -1 }],
	])("%s is refused", async (_name, event) => {
		let thrown: unknown;
		await sent((peer) => {
			try {
				peer.send(event);
			} catch (error) {
				thrown = error;
			}
		});
		expect(thrown).toBeInstanceOf(Error);
	});

	test("raw text is sent as it is", async () => {
		expect(await sent((peer) => peer.sendRaw(": a comment\n\n"))).toBe(
			": a comment\n\n",
		);
	});

	test("a stream whose open sends nothing starts with a comment, for the headers to be sent", async () => {
		const quiet = await open(new ServerSentEventsSource());
		expect(await quiet.readRaw()).toBe(":\n\n");

		const talks = await open(
			new ServerSentEventsSource({ open: (peer) => peer.sendMessage("hi") }),
		);
		expect(await talks.readRaw()).toBe("data: hi\n\n");
	});
});

describe("a peer", () => {
	test("opens when the body is first read, and not before", async () => {
		const onOpen = vi.fn();
		const source = new ServerSentEventsSource({ open: onOpen });

		const reader = await open(source);
		expect(onOpen).not.toHaveBeenCalled();
		expect(source.peers.size).toBe(0);

		void reader.read();
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(source.peers.size).toBe(1);
	});

	test("a response that is never read leaves nothing behind", async () => {
		const onOpen = vi.fn();
		const onClose = vi.fn();
		const source = new ServerSentEventsSource({ open: onOpen, close: onClose });

		// What an adapter does for a HEAD.
		await (await open(source)).cancel();

		expect(onOpen).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
		expect(source.peers.size).toBe(0);
	});

	test("gets what is sent while its reader waits, and what was sent before", async () => {
		let peer!: ServerSentEventsPeer;
		const source = new ServerSentEventsSource({
			open(opened) {
				peer = opened;
				peer.sendMessage("first");
				peer.sendMessage("second");
			},
		});
		const reader = await open(source);

		// What waits is read as one chunk.
		expect(await reader.read()).toBe("data: first\n\ndata: second\n\n");

		const waiting = reader.read();
		peer.sendMessage("third");
		expect(await waiting).toBe("data: third\n\n");
	});

	test("close() ends the stream after what was sent", async () => {
		const onClose = vi.fn();
		const source = new ServerSentEventsSource({
			open(peer) {
				peer.sendMessage("last");
				expect(peer.closed).toBe(false);
				peer.close();
				expect(peer.closed).toBe(true);
				// Nothing more gets through, and nothing happens twice.
				peer.sendMessage("too late");
				peer.close();
			},
			close: onClose,
		});
		const reader = await open(source);

		expect(await reader.read()).toBe("data: last\n\n");
		expect(await reader.read()).toBe(null);
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(source.peers.size).toBe(0);
	});

	test("close() ends a read that waits", async () => {
		let peer!: ServerSentEventsPeer;
		const source = new ServerSentEventsSource({
			open: (opened) => (peer = opened),
		});
		const reader = await open(source);

		const waiting = reader.read();
		peer.close();
		expect(await waiting).toBe(null);
	});

	test("a client that goes away closes it", async () => {
		const onClose = vi.fn();
		let peer!: ServerSentEventsPeer;
		const source = new ServerSentEventsSource({
			open: (opened) => (peer = opened),
			close: onClose,
		});
		const reader = await open(source);

		const waiting = reader.read();
		await reader.cancel();

		expect(await waiting).toBe(null);
		expect(peer.closed).toBe(true);
		expect(onClose).toHaveBeenCalledWith(peer);
		expect(source.peers.size).toBe(0);
	});

	test("an error in open is reported and closes it", async () => {
		const request = fakeRequest();
		const source = new ServerSentEventsSource({
			open() {
				throw new Error("open failed");
			},
		});
		const reader = await open(source, request);

		expect(await reader.read()).toBe(null);
		expect(request.reported).toEqual([new Error("open failed")]);
		expect(source.peers.size).toBe(0);
	});

	test("an error in close is reported", async () => {
		const request = fakeRequest();
		const source = new ServerSentEventsSource({
			open: (peer) => peer.close(),
			close() {
				throw new Error("close failed");
			},
		});

		expect(await (await open(source, request)).read()).toBe(null);
		expect(request.reported).toEqual([new Error("close failed")]);
	});
});

describe("a client that does not read", () => {
	test("is closed when more than the limit waits for it, and what waited is dropped", async () => {
		let peer!: ServerSentEventsPeer;
		const onClose = vi.fn();
		const source = new ServerSentEventsSource({
			open: (opened) => (peer = opened),
			close: onClose,
			maxBufferBytesPerClient: 100,
		});
		const reader = await open(source);
		// The read that opens the peer takes the first chunk.
		const first = reader.read();
		peer.sendRaw("x".repeat(10));
		await first;

		// 60 and 40 are the limit, and no more.
		peer.sendRaw("a".repeat(60));
		peer.sendRaw("b".repeat(40));
		expect(peer.closed).toBe(false);

		peer.sendRaw("c");
		expect(peer.closed).toBe(true);
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(await reader.read()).toBe(null);
	});

	test("a chunk that would go over the limit is not added to what waits, however large", async () => {
		let peer!: ServerSentEventsPeer;
		const source = new ServerSentEventsSource({
			open: (opened) => (peer = opened),
			maxBufferBytesPerClient: 100,
		});
		const reader = await open(source);
		const first = reader.read();
		peer.sendRaw("x");
		await first;

		peer.sendRaw("a".repeat(60));
		peer.sendRaw("b".repeat(60));
		expect(peer.closed).toBe(true);
		expect(await reader.read()).toBe(null);
	});

	test("an event that is larger than the limit is sent to a client that keeps up", async () => {
		let peer!: ServerSentEventsPeer;
		const source = new ServerSentEventsSource({
			// Nobody reads yet when a stream opens.
			open: (opened) => (peer = opened).sendRaw("s".repeat(500)),
			maxBufferBytesPerClient: 100,
		});
		const reader = await open(source);
		expect(await reader.read()).toBe("s".repeat(500));

		// Nothing waits, and nobody reads at this moment.
		peer.sendRaw("t".repeat(500));
		expect(peer.closed).toBe(false);
		expect(await reader.read()).toBe("t".repeat(500));
	});

	test("the default limit is 64 KiB", async () => {
		let peer!: ServerSentEventsPeer;
		const source = new ServerSentEventsSource({
			open: (opened) => (peer = opened),
		});
		const reader = await open(source);
		const first = reader.read();
		peer.sendRaw("x");
		await first;

		peer.sendRaw("a".repeat(64 * 1024 - 1));
		peer.sendRaw("b");
		expect(peer.closed).toBe(false);
		peer.sendRaw("c");
		expect(peer.closed).toBe(true);
	});

	test("a ping is not added to what waits", async () => {
		let peer!: ServerSentEventsPeer;
		const source = new ServerSentEventsSource({
			open: (opened) => (peer = opened),
		});
		const reader = await open(source);
		const first = reader.read();
		peer.sendMessage("one");
		await first;

		peer.sendMessage("two");
		peer.ping();
		peer.close();

		expect(await reader.readWaiting()).toBe("data: two\n\n");
	});
});

describe("pings", () => {
	test("are sent at the interval, and stop with the peer", async () => {
		vi.useFakeTimers();
		try {
			let peer!: ServerSentEventsPeer;
			const source = new ServerSentEventsSource({
				open: (opened) => (peer = opened),
				pingInterval: 1000,
			});
			const reader = await open(source);

			const first = reader.read();
			await vi.advanceTimersByTimeAsync(1000);
			expect(await first).toBe(":\n\n");

			const second = reader.read();
			await vi.advanceTimersByTimeAsync(1000);
			expect(await second).toBe(":\n\n");

			peer.close();
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	test.each([
		["closed", (peer: ServerSentEventsPeer) => peer.close()],
		[
			"threw for",
			() => {
				throw new Error("open failed");
			},
		],
	])("are not started for a peer that its open %s", async (_, opening) => {
		vi.useFakeTimers();
		try {
			const source = new ServerSentEventsSource({
				open: opening,
				pingInterval: 1000,
			});
			const reader = await open(source);

			expect(await reader.read()).toBe(null);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	test("are not started for a stream that a closing server closed at once", async () => {
		vi.useFakeTimers();
		try {
			const source = new ServerSentEventsSource({ pingInterval: 1000 });
			const reader = await open(
				source,
				fakeRequest({ closingSignal: AbortSignal.abort() }),
			);

			expect(await reader.readRaw()).toBe(":\n\n");
			expect(await reader.read()).toBe(null);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("upgrade", () => {
	test("gives the peer its data, from the context", async () => {
		const source = new ServerSentEventsSource<
			{ id: string },
			BaseContext & { user: { id: string } }
		>({
			upgrade: (ctx) => ({ id: ctx.user.id }),
			open: (peer) => peer.sendMessage(`hello ${peer.data.id}`),
		});
		const reader = await open(source, fakeRequest(), { user: { id: "u1" } });

		expect(await reader.read()).toBe("data: hello u1\n\n");
	});

	test("can be async", async () => {
		const source = new ServerSentEventsSource<number>({
			upgrade: async () => 7,
			open: (peer) => peer.sendMessage(String(peer.data)),
		});

		expect(await (await open(source)).read()).toBe("data: 7\n\n");
	});

	test("an object with a then is waited for", async () => {
		const source = new ServerSentEventsSource<number>({
			upgrade: () =>
				({
					then(resolve: (data: number) => void) {
						resolve(7);
					},
				}) as unknown as Promise<number>,
			open: (peer) => peer.sendMessage(String(peer.data)),
		});

		expect(await (await open(source)).read()).toBe("data: 7\n\n");
	});

	test("sees the request, and so the last event that the client saw", async () => {
		const source = new ServerSentEventsSource<string | null>({
			upgrade: ({ request }) => request.headers.get("last-event-id"),
			open: (peer) => peer.sendMessage(`after ${peer.data}`),
		});
		const reader = await open(
			source,
			fakeRequest({ headers: { "last-event-id": "41" } }),
		);

		expect(await reader.read()).toBe("data: after 41\n\n");
	});

	test.each([
		["a typed response", () => text("Conflict", { status: 409 })],
		["a JSON response", () => json({ error: "no" }, { status: 401 })],
		["a response of Bartok", () => new BartokResponse(null, { status: 204 })],
		["a Fetch response", () => new Response(null, { status: 204 })],
	])("%s is the answer, and no peer is made", async (_name, make) => {
		const onOpen = vi.fn();
		const answer = make();
		const source = new ServerSentEventsSource({
			upgrade: () => answer,
			open: onOpen,
		});

		expect(await source.respond(ctxOf(fakeRequest()))).toBe(answer);
		expect(onOpen).not.toHaveBeenCalled();
		expect(source.peers.size).toBe(0);
	});

	test("an object that is not a response is data", async () => {
		const data = { status: 200, body: "not a response" };
		const source = new ServerSentEventsSource<typeof data>({
			upgrade: () => data,
			open: (peer) => peer.sendMessage(String(peer.data === data)),
		});

		expect(await (await open(source)).read()).toBe("data: true\n\n");
	});

	test("what it throws is the handler's to answer", () => {
		const source = new ServerSentEventsSource({
			upgrade() {
				throw new Error("upgrade failed");
			},
		});

		expect(() => source.respond(ctxOf(fakeRequest()))).toThrow(
			"upgrade failed",
		);
	});
});

describe("broadcast", () => {
	// Peers that are open, each with a read that waits for the broadcast.
	async function peers(
		source: ServerSentEventsSource<any, any>,
		count: number,
	) {
		const reads: Promise<string | null>[] = [];
		for (let i = 0; i < count; i++) {
			const reader = await open(source, fakeRequest(), { index: i });
			reads.push(reader.read());
		}
		return reads;
	}

	test("sends to every peer", async () => {
		const source = new ServerSentEventsSource();
		const reads = await peers(source, 3);
		expect(source.peers.size).toBe(3);

		source.broadcast({ event: "tick", data: "1" });

		expect(await Promise.all(reads)).toEqual(
			Array(3).fill("event: tick\ndata: 1\n\n"),
		);
	});

	test("sends to the peers that the filter lets through", async () => {
		const source = new ServerSentEventsSource<
			number,
			BaseContext & { index: number }
		>({ upgrade: (ctx) => ctx.index });
		const reads = await peers(source, 3);

		source.broadcast({ data: "odd" }, (peer) => peer.data % 2 === 1);
		source.broadcast({ data: "all" });

		expect(await Promise.all(reads)).toEqual([
			"data: all\n\n",
			"data: odd\n\n",
			"data: all\n\n",
		]);
	});

	test("is not disturbed by a peer that closes another in its filter", async () => {
		const source = new ServerSentEventsSource<
			number,
			BaseContext & { index: number }
		>({ upgrade: (ctx) => ctx.index });
		const reads = await peers(source, 3);
		const [, second] = [...source.peers];

		source.broadcast({ data: "x" }, (peer) => {
			if (peer.data === 0) second!.close();
			return true;
		});

		expect(await Promise.all(reads)).toEqual([
			"data: x\n\n",
			null,
			"data: x\n\n",
		]);
	});

	test("refuses a bad event before it sends anything", async () => {
		const source = new ServerSentEventsSource();
		const reads = await peers(source, 1);
		void reads;

		expect(() => source.broadcast({ id: "a\nb" })).toThrow();
	});

	test("with nobody listening does nothing", () => {
		expect(() =>
			new ServerSentEventsSource().broadcast({ data: "x" }),
		).not.toThrow();
	});
});

describe("a server that closes", () => {
	test("closes the peers of its requests, and not those of another server", async () => {
		const one = new AbortController();
		const other = new AbortController();
		const source = new ServerSentEventsSource();

		const ours = await open(source, fakeRequest({ closingSignal: one.signal }));
		const theirs = await open(
			source,
			fakeRequest({ closingSignal: other.signal }),
		);
		const none = await open(source);
		const reads = [ours.read(), theirs.read(), none.read()];

		one.abort();
		expect(await reads[0]).toBe(null);
		expect(source.peers.size).toBe(2);

		source.broadcast({ data: "still here" });
		expect(await reads[1]).toBe("data: still here\n\n");
		expect(await reads[2]).toBe("data: still here\n\n");
	});

	test("shutdown gets a last word in before the peer is closed", async () => {
		const closing = new AbortController();
		const order: string[] = [];
		const source = new ServerSentEventsSource({
			async shutdown(peer) {
				order.push("shutdown");
				await Promise.resolve();
				peer.send({ event: "bye" });
			},
			close: () => order.push("close"),
		});
		const reader = await open(
			source,
			fakeRequest({ closingSignal: closing.signal }),
		);
		const waiting = reader.read();

		closing.abort();

		expect(await waiting).toBe("event: bye\n\n");
		expect(await reader.read()).toBe(null);
		expect(order).toEqual(["shutdown", "close"]);
	});

	test("a shutdown that throws is reported, and the peer is closed all the same", async () => {
		const closing = new AbortController();
		const request = fakeRequest({ closingSignal: closing.signal });
		const source = new ServerSentEventsSource({
			shutdown() {
				throw new Error("shutdown failed");
			},
		});
		const reader = await open(source, request);
		const waiting = reader.read();

		closing.abort();

		expect(await waiting).toBe(null);
		expect(request.reported).toEqual([new Error("shutdown failed")]);
	});

	test("a stream that starts after the server began to close gets its last word and is closed", async () => {
		const closing = new AbortController();
		const add = vi.spyOn(closing.signal, "addEventListener");
		const order: string[] = [];
		const source = new ServerSentEventsSource({
			// What a server may close during: a look at who asks.
			async upgrade() {
				await new Promise((resolve) => setTimeout(resolve, 5));
				return undefined;
			},
			open(peer) {
				order.push("open");
				peer.sendMessage("welcome");
			},
			async shutdown(peer) {
				order.push("shutdown");
				await Promise.resolve();
				peer.send({ event: "bye" });
			},
			close: () => order.push("close"),
		});

		const response = source.respond(
			ctxOf(fakeRequest({ closingSignal: closing.signal })),
		);
		closing.abort();
		const reader = new Reader(await response);

		expect(await reader.read()).toBe("data: welcome\n\n");
		expect(await reader.read()).toBe("event: bye\n\n");
		expect(await reader.read()).toBe(null);
		expect(order).toEqual(["open", "shutdown", "close"]);
		expect(source.peers.size).toBe(0);
		// A signal that is aborted is not listened to.
		expect(add).not.toHaveBeenCalled();
	});

	test("and is closed at once when there is no last word", async () => {
		const source = new ServerSentEventsSource();
		const reader = await open(
			source,
			fakeRequest({ closingSignal: AbortSignal.abort() }),
		);

		// The comment that sends the headers, and the end.
		expect(await reader.readRaw()).toBe(":\n\n");
		expect(await reader.read()).toBe(null);
		expect(source.peers.size).toBe(0);
	});

	test("a peer that its open closed has no last word", async () => {
		const shutdown = vi.fn();
		const source = new ServerSentEventsSource({
			open: (peer) => peer.close(),
			shutdown,
		});
		const reader = await open(
			source,
			fakeRequest({ closingSignal: AbortSignal.abort() }),
		);

		expect(await reader.read()).toBe(null);
		expect(shutdown).not.toHaveBeenCalled();
	});

	test("the signal is listened to once for all the peers, and not at all without one", async () => {
		const closing = new AbortController();
		const add = vi.spyOn(closing.signal, "addEventListener");
		const remove = vi.spyOn(closing.signal, "removeEventListener");
		const source = new ServerSentEventsSource();

		const readers = [];
		for (let i = 0; i < 3; i++) {
			const reader = await open(
				source,
				fakeRequest({ closingSignal: closing.signal }),
			);
			void reader.read();
			readers.push(reader);
		}
		expect(add).toHaveBeenCalledTimes(1);
		expect(remove).not.toHaveBeenCalled();

		for (const reader of readers) await reader.cancel();
		expect(remove).toHaveBeenCalledTimes(1);

		// And again for the next peer.
		void (
			await open(source, fakeRequest({ closingSignal: closing.signal }))
		).read();
		expect(add).toHaveBeenCalledTimes(2);
	});
});

describe("on Bun", () => {
	test("the request is told not to time out", async () => {
		const timeout = vi.fn();
		const webRequest = new Request("http://localhost/events");
		const request = fakeRequest({
			adapter: { name: "bun", server: { timeout }, request: webRequest },
		});

		void (await open(new ServerSentEventsSource(), request)).read();

		expect(timeout).toHaveBeenCalledWith(webRequest, 0);
	});
});

describe("serverSentEvents()", () => {
	test("is a stream for one request", async () => {
		const onClose = vi.fn();
		const request = fakeRequest();
		const response = serverSentEvents(request as unknown as BartokRequest, {
			headers: { "x-one": "1" },
			onOpen(peer) {
				peer.sendMessage("hello");
				peer.close();
			},
			onClose,
		});
		const reader = new Reader(response);

		expect(reader.response.headers.get("x-one")).toBe("1");
		expect(await reader.readWaiting()).toBe("data: hello\n\n");
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	test("has onShutdown", async () => {
		const closing = new AbortController();
		const request = fakeRequest({ closingSignal: closing.signal });
		const reader = new Reader(
			serverSentEvents(request as unknown as BartokRequest, {
				onShutdown: (peer) => peer.send({ event: "bye" }),
			}),
		);
		const waiting = reader.read();

		closing.abort();

		expect(await waiting).toBe("event: bye\n\n");
	});
});

describe("serverSentEvents() of an iterable", () => {
	const eventsOf = (
		request: FakeRequest,
		events: ServerSentEventsIterable,
		options?: { headers?: Record<string, string>; pingInterval?: number },
	) =>
		new Reader(
			serverSentEvents(request as unknown as BartokRequest, events, options),
		);

	// Something to wait for that a signal can cut short, as a timer or a
	// fetch can be.
	const forever = (signal: AbortSignal) =>
		new Promise<never>((_, reject) => {
			signal.addEventListener("abort", () => {
				reject(new DOMException("Aborted", "AbortError"));
			});
		});

	// Lets what is waiting for a promise go on.
	const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

	test("sends what a generator yields, and ends when it does", async () => {
		const reader = eventsOf(fakeRequest(), async function* () {
			yield { data: "one" };
			yield { event: "tick", data: "two\nlines", id: "a" };
		});

		expect(Object.fromEntries(reader.response.headers)).toEqual({
			"content-type": "text/event-stream",
			"cache-control": "no-cache, no-transform",
			"x-accel-buffering": "no",
		});
		expect(await reader.read()).toBe("data: one\n\n");
		expect(await reader.read()).toBe(
			"event: tick\ndata: two\ndata: lines\nid: a\n\n",
		);
		expect(await reader.read()).toBeNull();
		// And stays ended.
		expect(await reader.read()).toBeNull();
	});

	test("has the headers of its options, which win", () => {
		const reader = eventsOf(fakeRequest(), (async function* () {})(), {
			headers: { "cache-control": "no-store", "x-one": "1" },
		});

		expect(Object.fromEntries(reader.response.headers)).toEqual({
			"content-type": "text/event-stream",
			"cache-control": "no-store",
			"x-accel-buffering": "no",
			"x-one": "1",
		});
	});

	test("starts with a comment, before the generator has anything", async () => {
		let asked = false;
		const reader = eventsOf(fakeRequest(), async function* (signal) {
			asked = true;
			await forever(signal);
			yield {};
		});

		expect(await reader.readRaw()).toBe(":\n\n");
		expect(asked).toBe(false);

		await reader.cancel();
	});

	test("takes an iterable as well as a function", async () => {
		const events = {
			async *[Symbol.asyncIterator]() {
				yield { data: "one" };
			},
		};
		const reader = eventsOf(fakeRequest(), events);

		expect(await reader.read()).toBe("data: one\n\n");
		expect(await reader.read()).toBeNull();
	});

	test("asks for an event when the client takes one, and not before", async () => {
		let made = 0;
		const reader = eventsOf(fakeRequest(), async function* () {
			for (;;) yield { data: String(++made) };
		});

		expect(await reader.read()).toBe("data: 1\n\n");
		await tick();
		expect(made).toBe(1);

		expect(await reader.read()).toBe("data: 2\n\n");
		await tick();
		expect(made).toBe(2);

		await reader.cancel();
	});

	test("an event with nothing in it is not sent", async () => {
		const reader = eventsOf(fakeRequest(), async function* () {
			yield {};
			yield { data: "one" };
		});

		expect(await reader.read()).toBe("data: one\n\n");
	});

	test("a response that nobody reads calls no function", async () => {
		const events = vi.fn();
		const response = serverSentEvents(
			fakeRequest() as unknown as BartokRequest,
			events,
		) as BartokResponse;

		await (response.body as unknown as AsyncIterator<Uint8Array>).return!();

		expect(events).not.toHaveBeenCalled();
	});

	test("and finishes a generator that was given as it is, without running it", async () => {
		let ran = false;
		const events = (async function* () {
			ran = true;
			yield {};
		})();
		const response = serverSentEvents(
			fakeRequest() as unknown as BartokRequest,
			events,
		) as BartokResponse;

		await (response.body as unknown as AsyncIterator<Uint8Array>).return!();

		expect(await events.next()).toEqual({ done: true, value: undefined });
		expect(ran).toBe(false);
	});

	describe("a client that goes away", () => {
		test("ends a generator that waits at a yield, and aborts its signal", async () => {
			let signal: AbortSignal | undefined;
			let cleaned = false;
			const reader = eventsOf(fakeRequest(), async function* (s) {
				signal = s;
				try {
					for (;;) yield { data: "one" };
				} finally {
					cleaned = true;
				}
			});

			await reader.read();
			expect(signal!.aborted).toBe(false);

			await reader.cancel();
			await tick();

			expect(signal!.aborted).toBe(true);
			expect(cleaned).toBe(true);
			expect(await reader.read()).toBeNull();
		});

		test("ends the read that waits, and a generator that is busy through its signal", async () => {
			const request = fakeRequest();
			let cleaned = false;
			const reader = eventsOf(request, async function* (signal) {
				try {
					yield { data: "one" };
					await forever(signal);
					yield { data: "never" };
				} finally {
					cleaned = true;
				}
			});

			await reader.read();
			const waiting = reader.read();
			await tick();
			expect(cleaned).toBe(false);

			await reader.cancel();

			expect(await waiting).toBeNull();
			await tick();
			expect(cleaned).toBe(true);
			// What stops with an abort error has stopped as it was told.
			expect(request.reported).toEqual([]);
		});

		test("does not wait for a generator that does not listen", async () => {
			let resume!: () => void;
			let after = "";
			const reader = eventsOf(fakeRequest(), async function* () {
				await new Promise<void>((resolve) => (resume = resolve));
				after += "resumed";
				try {
					yield { data: "nobody gets this" };
					after += ", went on";
				} finally {
					after += ", cleaned";
				}
			});

			const waiting = reader.read();
			await tick();
			await reader.cancel();
			expect(await waiting).toBeNull();

			// It is told when it next yields.
			resume();
			await tick();
			expect(after).toBe("resumed, cleaned");
		});

		test("what the generator throws when it is told is reported, unless it is the abort", async () => {
			const request = fakeRequest();
			const reader = eventsOf(request, async function* () {
				try {
					for (;;) yield { data: "one" };
				} finally {
					// eslint-disable-next-line no-unsafe-finally
					throw new Error("cleanup failed");
				}
			});

			await reader.read();
			await reader.cancel();
			await tick();

			expect(request.reported).toEqual([new Error("cleanup failed")]);
		});

		test("and so is what a busy generator throws afterwards", async () => {
			const request = fakeRequest();
			let resume!: () => void;
			const reader = eventsOf(request, async function* () {
				await new Promise<void>((resolve) => (resume = resolve));
				throw new Error("too late");
				yield {};
			});

			const waiting = reader.read();
			await tick();
			await reader.cancel();
			await waiting;
			resume();
			await tick();

			expect(request.reported).toEqual([new Error("too late")]);
		});
	});

	describe("a server that closes", () => {
		test("ends the stream at once and tells the generator", async () => {
			const closing = new AbortController();
			const request = fakeRequest({ closingSignal: closing.signal });
			let cleaned = false;
			let signal: AbortSignal | undefined;
			const reader = eventsOf(request, async function* (s) {
				signal = s;
				try {
					yield { data: "one" };
					await forever(s);
				} finally {
					cleaned = true;
				}
			});

			await reader.read();
			const waiting = reader.read();
			await tick();

			closing.abort();

			expect(await waiting).toBeNull();
			await tick();
			expect(signal!.aborted).toBe(true);
			expect(cleaned).toBe(true);
			expect(request.reported).toEqual([]);
		});

		test("ends one that the client is not reading", async () => {
			const closing = new AbortController();
			const request = fakeRequest({ closingSignal: closing.signal });
			let cleaned = false;
			const reader = eventsOf(request, async function* () {
				try {
					for (;;) yield { data: "one" };
				} finally {
					cleaned = true;
				}
			});

			await reader.read();
			closing.abort();
			await tick();

			expect(cleaned).toBe(true);
			expect(await reader.read()).toBeNull();
		});

		test("a stream that starts after that is empty, and its generator runs nothing", async () => {
			const closing = new AbortController();
			closing.abort();
			let ran = false;
			const reader = eventsOf(
				fakeRequest({ closingSignal: closing.signal }),
				async function* () {
					ran = true;
					yield { data: "one" };
				},
			);

			expect(await reader.readRaw()).toBeNull();
			await tick();
			expect(ran).toBe(false);
		});

		test("the signal is not listened to after the end, nor without a stream", async () => {
			const closing = new AbortController();
			const add = vi.spyOn(closing.signal, "addEventListener");
			const remove = vi.spyOn(closing.signal, "removeEventListener");
			const request = fakeRequest({ closingSignal: closing.signal });

			const reader = eventsOf(request, async function* () {
				yield { data: "one" };
			});
			expect(add).not.toHaveBeenCalled();

			await reader.read();
			expect(add).toHaveBeenCalledTimes(1);
			expect(await reader.read()).toBeNull();
			expect(remove).toHaveBeenCalledWith("abort", add.mock.calls[0]![1]);
		});
	});

	describe("an error", () => {
		test("of the generator fails the body, and aborts the signal", async () => {
			const request = fakeRequest();
			let signal: AbortSignal | undefined;
			const reader = eventsOf(request, async function* (s) {
				signal = s;
				yield { data: "one" };
				throw new Error("broken");
			});

			await reader.read();
			await expect(reader.read()).rejects.toThrow("broken");
			expect(signal!.aborted).toBe(true);
			// The adapter reports what a body fails with.
			expect(request.reported).toEqual([]);
			expect(await reader.read()).toBeNull();
		});

		test("of the function that makes the events fails the body", async () => {
			const reader = eventsOf(fakeRequest(), () => {
				throw new Error("no events");
			});

			await expect(reader.readRaw()).rejects.toThrow("no events");
			expect(await reader.read()).toBeNull();
		});

		test("in an event fails the body, and the generator is told", async () => {
			let cleaned = false;
			const reader = eventsOf(fakeRequest(), async function* () {
				try {
					yield { event: "two\nlines" };
					yield { data: "never" };
				} finally {
					cleaned = true;
				}
			});

			await expect(reader.read()).rejects.toThrow(
				"An event name cannot have a line break",
			);
			await tick();
			expect(cleaned).toBe(true);
		});
	});

	describe("pingInterval", () => {
		test("sends a comment while the generator has nothing, and then what it has", async () => {
			let resume!: () => void;
			const reader = eventsOf(
				fakeRequest(),
				async function* () {
					await new Promise<void>((resolve) => (resume = resolve));
					yield { data: "at last" };
				},
				{ pingInterval: 10 },
			);

			expect(await reader.readRaw()).toBe(":\n\n");
			expect(await reader.read()).toBe(":\n\n");
			expect(await reader.read()).toBe(":\n\n");

			resume();
			expect(await reader.read()).toBe("data: at last\n\n");
			expect(await reader.read()).toBeNull();
		});

		test("what the generator had while the comment was sent is not lost", async () => {
			let resume!: () => void;
			const reader = eventsOf(
				fakeRequest(),
				async function* () {
					await new Promise<void>((resolve) => (resume = resolve));
					yield { data: "one" };
					yield { data: "two" };
				},
				{ pingInterval: 10 },
			);

			await reader.readRaw();
			expect(await reader.read()).toBe(":\n\n");
			// Nobody reads now, as when the comment is being written.
			resume();
			await tick();

			expect(await reader.read()).toBe("data: one\n\n");
			expect(await reader.read()).toBe("data: two\n\n");
			expect(await reader.read()).toBeNull();
		});

		test("nor is an error that it had then", async () => {
			const request = fakeRequest();
			let resume!: () => void;
			const events = async function* () {
				await new Promise<void>((resolve) => (resume = resolve));
				throw new Error("broken");
				yield {};
			};

			const reader = eventsOf(request, events, { pingInterval: 10 });
			await reader.readRaw();
			expect(await reader.read()).toBe(":\n\n");
			resume();
			await tick();
			await expect(reader.read()).rejects.toThrow("broken");

			// A client that went away meanwhile cannot be given it.
			const gone = eventsOf(request, events, { pingInterval: 10 });
			await gone.readRaw();
			expect(await gone.read()).toBe(":\n\n");
			resume();
			await tick();
			await gone.cancel();
			expect(request.reported).toEqual([new Error("broken")]);
		});

		test("leaves no timer behind", async () => {
			vi.useFakeTimers();
			try {
				const reader = eventsOf(
					fakeRequest(),
					async function* (signal) {
						yield { data: "one" };
						await forever(signal);
					},
					{ pingInterval: 1000 },
				);

				await reader.read();
				expect(vi.getTimerCount()).toBe(0);

				const waiting = reader.read();
				expect(vi.getTimerCount()).toBe(1);

				await reader.cancel();
				expect(await waiting).toBeNull();
				expect(vi.getTimerCount()).toBe(0);
			} finally {
				vi.useRealTimers();
			}
		});
	});

	test("on Bun the request is told not to time out", async () => {
		const timeout = vi.fn();
		const webRequest = new Request("http://localhost/events");
		const request = fakeRequest({
			adapter: { name: "bun", server: { timeout }, request: webRequest },
		});

		const reader = eventsOf(request, async function* () {});
		expect(timeout).not.toHaveBeenCalled();

		await reader.readRaw();
		expect(timeout).toHaveBeenCalledWith(webRequest, 0);
	});
});

describe("in an app", () => {
	test("the source's handler is the handler of a route", async () => {
		const source = new ServerSentEventsSource({
			open(peer) {
				peer.sendMessage("via the handler");
				peer.close();
			},
		});
		const handler = bartok().get("/events", source.handler).createHandler();

		const response = await handler(ctxOf(fakeRequest()));

		expect(await new Reader(response).readWaiting()).toBe(
			"data: via the handler\n\n",
		);
	});

	test("a source that needs something of the context takes a route that has it", async () => {
		const source = new ServerSentEventsSource<
			string,
			BaseContext & { user: string }
		>({
			upgrade: (ctx) => ctx.user,
			open(peer) {
				peer.sendMessage(peer.data);
				peer.close();
			},
		});
		const app = bartok().decorate("user", "ada");
		const handler = app.get("/events", source.handler).createHandler();

		// @ts-expect-error: nothing gives this app a user.
		bartok().get("/events", source.handler);

		const response = await handler(ctxOf(fakeRequest()));
		expect(await new Reader(response).readWaiting()).toBe("data: ada\n\n");
	});
});
