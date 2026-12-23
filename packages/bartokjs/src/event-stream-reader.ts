// A reader of event streams for the client. Like the client it imports
// nothing but types, and a program that does not name it does not get it.
import type { ClientRequest, ClientRequestInit } from "./client.ts";

/** An event as a client reads it from a stream of server-sent events. */
export interface EventStreamMessage {
	/** The name of the event: `message` for one that was sent without. */
	event: string;
	/** The data, with a line break between what was sent as several lines. */
	data: string;
	/**
	 * The last ID that the stream has said, by this event or by one before
	 * it, and empty when none has: a client that asks again says it in the
	 * `Last-Event-ID` header.
	 */
	lastEventId: string;
}

/** What {@link eventStreamReader} gives as the body of a response. */
export type EventStream = AsyncGenerator<EventStreamMessage, void, undefined>;

/** The options of {@link eventStreamReader}. */
export interface EventStreamReaderOptions {
	/**
	 * Asks again when the stream ends or breaks, as a browser's `EventSource`
	 * does: with the same request, and the last ID that the stream said in
	 * the `Last-Event-ID` header. It goes on until the server answers with a
	 * 204, until the program stops reading, or until the signal of the call
	 * is aborted. Without it the events end where the response ends.
	 */
	reconnect?: boolean;
	/**
	 * How many milliseconds to wait before asking again, until the stream
	 * says otherwise (`retry`). The default is 3,000.
	 */
	retry?: number;
}

/**
 * A reader for the client that reads a response as server-sent events, by
 * the rules that a browser's `EventSource` reads them with:
 *
 * ```ts
 * const options = {
 * 	readers: { "text/event-stream": eventStreamReader() },
 * } satisfies ClientOptions;
 *
 * const client = createClient<Api, typeof options>(options);
 *
 * const { body } = await client.get("/clock");
 * for await (const event of body as EventStream) {
 * 	console.log(event.data);
 * }
 * ```
 *
 * Leaving the loop lets go of the connection, and so does the signal of the
 * call. An event that has no data is not given, as a browser gives none:
 * the name alone says nothing to a client.
 */
export function eventStreamReader(
	options: EventStreamReaderOptions = {},
): (response: Response, request: ClientRequest) => EventStream {
	return (response, request) => read(response, request, options);
}

async function* read(
	response: Response,
	request: ClientRequest,
	options: EventStreamReaderOptions,
): EventStream {
	const { reconnect = false } = options;
	const signal = request.init.signal;
	let retry = options.retry ?? 3000;
	// The ID that holds since the last event was over.
	let lastEventId = "";
	// Of this stream alone: it is searched with across a `yield`.
	const lineEnd = /\r\n|\r|\n/g;

	for (;;) {
		const reader = response.body?.getReader();
		// Not fatal: bytes that are no UTF-8 are read as U+FFFD. And a byte
		// order mark at the start is dropped by it.
		const decoder = new TextDecoder();

		let buffer = "";
		// Where the search for the end of a line goes on in the buffer.
		let searched = 0;
		// The last line ended with a CR at the very end of what was there: a
		// LF that comes first in what comes next belongs to it.
		let afterCr = false;
		let data: string | undefined;
		let event = "";
		// The ID that an event which is still being read has said. That of
		// one that the last stream ended in the middle of is forgotten.
		let nextEventId = lastEventId;

		try {
			for (;;) {
				if (!reader) break;
				const { done, value } = await reader.read();
				// An event that the stream ends in the middle of is dropped.
				if (done) break;

				let text = decoder.decode(value, { stream: true });
				if (!text) continue;
				if (afterCr && text.charCodeAt(0) === 10) text = text.slice(1);
				afterCr = false;
				buffer += text;

				let start = 0;
				lineEnd.lastIndex = searched;
				for (;;) {
					const end = lineEnd.exec(buffer);
					if (!end) break;

					const line = buffer.slice(start, end.index);
					start = lineEnd.lastIndex;
					if (end[0] === "\r" && start === buffer.length) afterCr = true;

					if (line === "") {
						// The end of an event.
						lastEventId = nextEventId;
						const name = event;
						const sent = data;
						event = "";
						data = undefined;
						if (sent !== undefined) {
							yield { event: name || "message", data: sent, lastEventId };
						}
						continue;
					}

					const colon = line.indexOf(":");
					// A comment.
					if (colon === 0) continue;

					const field = colon === -1 ? line : line.slice(0, colon);
					let value = colon === -1 ? "" : line.slice(colon + 1);
					if (value.charCodeAt(0) === 32) value = value.slice(1);

					if (field === "data") {
						data = data === undefined ? value : `${data}\n${value}`;
					} else if (field === "event") {
						event = value;
					} else if (field === "id") {
						if (!value.includes("\0")) nextEventId = value;
					} else if (field === "retry") {
						if (/^[0-9]+$/.test(value)) retry = Number(value);
					}
				}

				buffer = buffer.slice(start);
				searched = buffer.length;
			}
		} catch (error) {
			// A connection that breaks is what asking again is for. One that
			// the program gave up is not.
			if (!reconnect || signal?.aborted) throw error;
		} finally {
			// Whoever reads this left in the middle, or an error did: the
			// connection is let go of. At the end of the stream it does nothing.
			reader?.cancel().catch(() => {});
		}

		if (!reconnect) return;

		// Asks again, and again when there is no answer at all: only an
		// answer can say that there is nothing more to ask for.
		for (;;) {
			await wait(retry, signal);

			const headers = new Headers(request.init.headers);
			if (lastEventId) headers.set("last-event-id", lastEventId);
			const init: ClientRequestInit = { ...request.init, headers };

			try {
				response = await request.fetch(request.url, init);
				break;
			} catch (error) {
				if (signal?.aborted) throw error;
			}
		}

		// The server has nothing more to say.
		if (response.status === 204) return;

		const type = response.headers.get("content-type") ?? "";
		if (
			response.status !== 200 ||
			type.split(";", 1)[0]!.trim().toLowerCase() !== "text/event-stream"
		) {
			response.body?.cancel().catch(() => {});
			throw new Error(
				`Reconnecting to the event stream failed: the server responded with ${response.status} ${type}`,
				{ cause: response },
			);
		}
	}
}

// Waits, unless the signal says not to: then it throws what the signal was
// aborted with, as `fetch` does.
function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason as Error);
			return;
		}

		const aborted = () => {
			clearTimeout(timer);
			reject(signal!.reason as Error);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", aborted);
			resolve();
		}, ms);
		signal?.addEventListener("abort", aborted, { once: true });
	});
}
