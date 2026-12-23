import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createNodeListener } from "./adapter-node/node-listener.ts";
import {
	createClient,
	type ClientOptions,
	type ClientRequest,
	type ClientRequestInit,
} from "./client.ts";
import {
	eventStreamReader,
	type EventStream,
	type EventStreamMessage,
	type EventStreamReaderOptions,
} from "./event-stream-reader.ts";
import { bartok } from "./http.ts";
import { empty } from "./response.ts";
import { serverSentEvents } from "./sse/sse.ts";

const encoder = new TextEncoder();

// A response whose body is the given chunks, each read by itself.
function responseOf(
	chunks: (string | Uint8Array)[],
	init: { status?: number; contentType?: string; onCancel?: () => void } = {},
): Response {
	let index = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			const chunk = chunks[index++];
			if (chunk === undefined) {
				controller.close();
			} else {
				controller.enqueue(
					typeof chunk === "string" ? encoder.encode(chunk) : chunk,
				);
			}
		},
		cancel: init.onCancel,
	});

	return new Response(body, {
		status: init.status ?? 200,
		headers: { "content-type": init.contentType ?? "text/event-stream" },
	});
}

// The request of a reader: nothing asks again unless the test says how.
function requestOf(
	fetch: ClientRequest["fetch"] = () =>
		Promise.reject(new Error("Nothing was to be asked")),
	signal?: AbortSignal,
): ClientRequest {
	const init: ClientRequestInit = {
		method: "GET",
		headers: new Headers({ accept: "text/event-stream" }),
	};
	if (signal) init.signal = signal;
	return { url: "http://localhost/events", init, fetch };
}

async function all(events: EventStream): Promise<EventStreamMessage[]> {
	const list: EventStreamMessage[] = [];
	for await (const event of events) list.push(event);
	return list;
}

const read = (
	chunks: (string | Uint8Array)[],
	options?: EventStreamReaderOptions,
) => all(eventStreamReader(options)(responseOf(chunks), requestOf()));

describe("the format", () => {
	test("an event has its data, and is a message unless it has a name", async () => {
		expect(await read(["data: one\n\n", "event: tick\ndata: two\n\n"])).toEqual(
			[
				{ event: "message", data: "one", lastEventId: "" },
				{ event: "tick", data: "two", lastEventId: "" },
			],
		);
	});

	test("lines of data are joined with a line break", async () => {
		expect(await read(["data: one\ndata:\ndata: three\n\n"])).toEqual([
			{ event: "message", data: "one\n\nthree", lastEventId: "" },
		]);
	});

	test("one space after the colon is dropped, and no more than one", async () => {
		expect(
			await read(["data:none\n\n", "data:  two\n\n", "data: a: b\n\n"]),
		).toEqual([
			{ event: "message", data: "none", lastEventId: "" },
			{ event: "message", data: " two", lastEventId: "" },
			{ event: "message", data: "a: b", lastEventId: "" },
		]);
	});

	test("a field without a colon has an empty value", async () => {
		expect(await read(["data\n\n", "data\ndata\n\n"])).toEqual([
			{ event: "message", data: "", lastEventId: "" },
			{ event: "message", data: "\n", lastEventId: "" },
		]);
	});

	test("comments and fields that mean nothing are passed over", async () => {
		expect(
			await read([": hello\n\n", ":\ndata: one\nfoo: bar\nDATA: no\n\n"]),
		).toEqual([{ event: "message", data: "one", lastEventId: "" }]);
	});

	test("an event without data is not given, and its name is forgotten", async () => {
		expect(await read(["event: bye\n\n", "data: one\n\n"])).toEqual([
			{ event: "message", data: "one", lastEventId: "" },
		]);
	});

	test("an ID stays until another is said, and an empty one takes it away", async () => {
		expect(
			await read([
				"id: a\ndata: one\n\n",
				"data: two\n\n",
				"id\ndata: three\n\n",
			]),
		).toEqual([
			{ event: "message", data: "one", lastEventId: "a" },
			{ event: "message", data: "two", lastEventId: "a" },
			{ event: "message", data: "three", lastEventId: "" },
		]);
	});

	test("an ID holds from the end of its event, also of one without data", async () => {
		expect(await read(["id: a\n\n", "data: one\n\n"])).toEqual([
			{ event: "message", data: "one", lastEventId: "a" },
		]);
	});

	test("an ID with a NUL is not one", async () => {
		expect(
			await read(["id: a\ndata: one\n\n", "id: b\0\ndata: two\n\n"]),
		).toEqual([
			{ event: "message", data: "one", lastEventId: "a" },
			{ event: "message", data: "two", lastEventId: "a" },
		]);
	});

	test("lines end with a LF, a CR or both", async () => {
		expect(
			await read(["data: one\r\rdata: two\r\n\r\ndata: three\n\n"]),
		).toEqual([
			{ event: "message", data: "one", lastEventId: "" },
			{ event: "message", data: "two", lastEventId: "" },
			{ event: "message", data: "three", lastEventId: "" },
		]);
	});

	test("a CR and its LF can come apart", async () => {
		expect(
			await read(["data: one\r", "\n\r", "\ndata: two\r\n", "\r\n"]),
		).toEqual([
			{ event: "message", data: "one", lastEventId: "" },
			{ event: "message", data: "two", lastEventId: "" },
		]);
	});

	test("an event that ends with a CR is given before anything follows", async () => {
		const events = eventStreamReader()(
			// What comes after it never does.
			new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(encoder.encode("data: one\r\r"));
					},
				}),
			),
			requestOf(),
		);

		expect(await events.next()).toEqual({
			done: false,
			value: { event: "message", data: "one", lastEventId: "" },
		});
		await events.return();
	});

	test("the text can be cut anywhere, inside a character too", async () => {
		const bytes = encoder.encode(
			"event: tick\r\ndata: żółć 🎻\r\nid: é\r\n\r\ndata: two\n\n",
		);

		expect(
			await read(Array.from(bytes, (byte) => Uint8Array.of(byte))),
		).toEqual([
			{ event: "tick", data: "żółć 🎻", lastEventId: "é" },
			{ event: "message", data: "two", lastEventId: "é" },
		]);
	});

	test("a byte order mark at the start is dropped", async () => {
		expect(await read(["﻿data: one\n\n"])).toEqual([
			{ event: "message", data: "one", lastEventId: "" },
		]);
	});

	test("an event that the stream ends in the middle of is dropped", async () => {
		expect(await read(["data: one\n\n", "data: two\n"])).toEqual([
			{ event: "message", data: "one", lastEventId: "" },
		]);
	});

	test("a long line that comes in many pieces is one line", async () => {
		const pieces = Array.from({ length: 200 }, (_, index) => `${index},`);

		expect(await read(["data: ", ...pieces, "\n\n"])).toEqual([
			{ event: "message", data: pieces.join(""), lastEventId: "" },
		]);
	});

	test("a response without a body has no events", async () => {
		const events = eventStreamReader()(new Response(null), requestOf());

		expect(await all(events)).toEqual([]);
	});
});

describe("without reconnect", () => {
	test("the events end where the response ends, and nothing is asked", async () => {
		const fetch = vi.fn();
		const events = eventStreamReader()(
			responseOf(["data: one\n\n"]),
			requestOf(fetch),
		);

		expect(await all(events)).toHaveLength(1);
		expect(fetch).not.toHaveBeenCalled();
	});

	test("leaving the loop lets go of the response", async () => {
		const onCancel = vi.fn();
		const events = eventStreamReader()(
			responseOf(["data: one\n\n", "data: two\n\n", "data: three\n\n"], {
				onCancel,
			}),
			requestOf(),
		);

		for await (const event of events) {
			expect(event.data).toBe("one");
			break;
		}

		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	test("a connection that breaks is an error", async () => {
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode("data: one\n\n"));
			},
			pull(controller) {
				controller.error(new Error("broken"));
			},
		});
		const events = eventStreamReader()(new Response(body), requestOf());

		expect((await events.next()).value).toMatchObject({ data: "one" });
		await expect(events.next()).rejects.toThrow("broken");
	});
});

describe("with reconnect", () => {
	// Answers one after another, and the requests that asked for them.
	function answers(...list: (Response | Error)[]) {
		const asked: { url: string; init: ClientRequestInit }[] = [];
		const fetch: ClientRequest["fetch"] = (url, init) => {
			asked.push({ url, init });
			const answer = list.shift() ?? gone();
			return answer instanceof Error
				? Promise.reject(answer)
				: Promise.resolve(answer);
		};

		return { asked, fetch };
	}

	const gone = () => new Response(null, { status: 204 });
	const reconnecting = (options: EventStreamReaderOptions = {}) =>
		eventStreamReader({ reconnect: true, retry: 1, ...options });

	test("asks again at the end of the stream, until a 204", async () => {
		const { asked, fetch } = answers(responseOf(["data: two\n\n"]), gone());
		const request = requestOf(fetch);
		const events = reconnecting()(responseOf(["data: one\n\n"]), request);

		expect((await all(events)).map((event) => event.data)).toEqual([
			"one",
			"two",
		]);
		expect(asked).toHaveLength(2);
		expect(asked[0]!.url).toBe("http://localhost/events");
		expect(asked[0]!.init.method).toBe("GET");
		expect(asked[0]!.init.headers.get("accept")).toBe("text/event-stream");
		// Nothing had an ID.
		expect(asked[0]!.init.headers.has("last-event-id")).toBe(false);
		// The request of the call is not written on.
		expect(asked[0]!.init.headers).not.toBe(request.init.headers);
	});

	test("says the last ID that it saw, of whichever stream", async () => {
		const { asked, fetch } = answers(
			responseOf(["data: two\n\n", "id: c\ndata: cut"]),
			responseOf(["id: d\n\n"]),
			gone(),
		);
		const events = reconnecting()(
			responseOf(["id: a\ndata: one\n\n", "id: b\n\n"]),
			requestOf(fetch),
		);

		expect(await all(events)).toEqual([
			{ event: "message", data: "one", lastEventId: "a" },
			// An ID stays over a new connection.
			{ event: "message", data: "two", lastEventId: "b" },
		]);
		expect(
			asked.map(({ init }) => init.headers.get("last-event-id")),
			// The ID of an event that was cut off does not count.
		).toEqual(["b", "b", "d"]);
	});

	test("asks again after a connection that breaks", async () => {
		const broken = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode("data: one\n\n"));
			},
			pull(controller) {
				controller.error(new Error("broken"));
			},
		});
		const { asked, fetch } = answers(responseOf(["data: two\n\n"]), gone());
		const events = reconnecting()(new Response(broken), requestOf(fetch));

		expect((await all(events)).map((event) => event.data)).toEqual([
			"one",
			"two",
		]);
		expect(asked).toHaveLength(2);
	});

	test("and again when there is no answer", async () => {
		const { asked, fetch } = answers(
			new TypeError("fetch failed"),
			new TypeError("fetch failed"),
			responseOf(["data: two\n\n"]),
			gone(),
		);
		const events = reconnecting()(responseOf([]), requestOf(fetch));

		expect((await all(events)).map((event) => event.data)).toEqual(["two"]);
		expect(asked).toHaveLength(4);
	});

	test("waits as long as the stream says, or as its option does", async () => {
		vi.useFakeTimers();
		try {
			const { asked, fetch } = answers(responseOf(["retry: 50\n\n"]), gone());
			const events = eventStreamReader({ reconnect: true, retry: 1000 })(
				responseOf([]),
				requestOf(fetch),
			);
			const done = all(events);

			await vi.advanceTimersByTimeAsync(999);
			expect(asked).toHaveLength(0);
			await vi.advanceTimersByTimeAsync(1);
			expect(asked).toHaveLength(1);

			await vi.advanceTimersByTimeAsync(49);
			expect(asked).toHaveLength(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(asked).toHaveLength(2);

			expect(await done).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	test("a retry that is not a number is not one", async () => {
		vi.useFakeTimers();
		try {
			const { asked, fetch } = answers(gone());
			const events = eventStreamReader({ reconnect: true, retry: 1000 })(
				responseOf(["retry: 5s\nretry: -1\nretry: 1.5\n\n"]),
				requestOf(fetch),
			);
			const done = all(events);

			await vi.advanceTimersByTimeAsync(999);
			expect(asked).toHaveLength(0);
			await vi.advanceTimersByTimeAsync(1);
			expect(asked).toHaveLength(1);
			await done;
		} finally {
			vi.useRealTimers();
		}
	});

	test("an answer that is no event stream is an error, with the response", async () => {
		const refused = Response.json({ error: "Who are you?" }, { status: 401 });
		const { fetch } = answers(refused);
		const events = reconnecting()(responseOf([]), requestOf(fetch));

		const error = await all(events).catch((error: unknown) => error as Error);

		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toBe(
			"Reconnecting to the event stream failed: the server responded with 401 application/json",
		);
		expect((error as Error).cause).toBe(refused);
	});

	test("a 200 of another type is an error as well", async () => {
		const { fetch } = answers(
			responseOf(["<p>Hello</p>"], { contentType: "text/html" }),
		);
		const events = reconnecting()(responseOf([]), requestOf(fetch));

		await expect(all(events)).rejects.toThrow(
			"Reconnecting to the event stream failed: the server responded with 200 text/html",
		);
	});

	test("leaving the loop asks for nothing more", async () => {
		const { asked, fetch } = answers();
		const events = reconnecting()(
			responseOf(["data: one\n\n"]),
			requestOf(fetch),
		);

		for await (const event of events) {
			expect(event.data).toBe("one");
			break;
		}
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(asked).toHaveLength(0);
	});

	test("the signal of the call stops the waiting", async () => {
		const controller = new AbortController();
		const { asked, fetch } = answers();
		const events = eventStreamReader({ reconnect: true, retry: 60_000 })(
			responseOf([]),
			requestOf(fetch, controller.signal),
		);

		const done = all(events);
		await new Promise((resolve) => setTimeout(resolve, 10));
		controller.abort();

		await expect(done).rejects.toMatchObject({ name: "AbortError" });
		expect(asked).toHaveLength(0);
	});

	test("and is given to what asks again", async () => {
		const controller = new AbortController();
		const { asked, fetch } = answers(gone());
		const events = reconnecting()(
			responseOf([]),
			requestOf(fetch, controller.signal),
		);

		await all(events);

		expect(asked[0]!.init.signal).toBe(controller.signal);
	});

	test("a read that the signal ended is not asked for again", async () => {
		const controller = new AbortController();
		const { asked, fetch } = answers();
		const body = new ReadableStream<Uint8Array>({
			start(stream) {
				controller.signal.addEventListener("abort", () => {
					stream.error(controller.signal.reason);
				});
			},
		});
		const events = reconnecting()(
			new Response(body),
			requestOf(fetch, controller.signal),
		);

		const done = all(events);
		controller.abort();

		await expect(done).rejects.toMatchObject({ name: "AbortError" });
		expect(asked).toHaveLength(0);
	});
});

describe("in the client", () => {
	let server: Server;
	let baseUrl: string;
	let connections = 0;

	const api = bartok()
		.get("/count", ({ request }) => {
			const from = Number(request.headers.get("last-event-id") ?? 0);
			if (from >= 4) return empty();

			connections++;
			return serverSentEvents(request, async function* () {
				yield { retry: 1 };
				yield { event: "count", data: String(from + 1), id: String(from + 1) };
				yield { event: "count", data: String(from + 2), id: String(from + 2) };
			});
		})
		.get("/forever", ({ request }) =>
			serverSentEvents(request, async function* (signal) {
				yield { data: "hello" };
				await new Promise((resolve) =>
					signal.addEventListener("abort", resolve),
				);
			}),
		);

	beforeAll(async () => {
		server = createServer(
			createNodeListener(api.createHandler({ onUnhandledError() {} })),
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterAll(() => {
		server.closeAllConnections();
		server.close();
	});

	test("without a reader an event stream is left unread", async () => {
		const client = createClient<typeof api>({ baseUrl });

		const result = await client.get("/forever");

		expect(result.status).toBe(200);
		expect(result.contentType).toBe("text/event-stream");
		expect(result.body).toBeUndefined();
		expect(result.response.bodyUsed).toBe(false);
		await result.response.body!.cancel();
	});

	test("with the reader its body is the events", async () => {
		const options = {
			baseUrl,
			readers: { "text/event-stream": eventStreamReader() },
		} satisfies ClientOptions;
		const client = createClient<typeof api, typeof options>(options);

		const { body } = await client.get("/forever");
		const events = body as EventStream;

		expect(await events.next()).toEqual({
			done: false,
			value: { event: "message", data: "hello", lastEventId: "" },
		});
		await events.return();
	});

	test("and with reconnect it goes on where each stream ended", async () => {
		connections = 0;
		const options = {
			baseUrl,
			readers: { "text/event-stream": eventStreamReader({ reconnect: true }) },
		} satisfies ClientOptions;
		const client = createClient<typeof api, typeof options>(options);

		const { body } = await client.get("/count");

		expect(await all(body as EventStream)).toEqual([
			{ event: "count", data: "1", lastEventId: "1" },
			{ event: "count", data: "2", lastEventId: "2" },
			{ event: "count", data: "3", lastEventId: "3" },
			{ event: "count", data: "4", lastEventId: "4" },
		]);
		expect(connections).toBe(2);
	});
});
