import { chain } from "../http.ts";
import type { RequestHeaders } from "../request.ts";
import {
	BartokResponse,
	FILE,
	UPGRADE,
	type ResponseBody,
	type SerializedResponse,
} from "../response.ts";
import { httpDate, notModified, unchanged } from "./conditional.ts";
import { weakTag } from "./tag.ts";

export interface EtagOptions {
	/**
	 * Computes an `ETag` from the body for a response that has none. With
	 * `false`, only the tags and the dates that the routes set are compared.
	 * A function computes the tag in place of `weakTag()`, and returns the
	 * header's value, including its quotes.
	 * @default true
	 */
	tag?: boolean | ((body: string | Uint8Array) => string);
	/**
	 * Maximum size in bytes of a streamed body that is buffered to compute
	 * its tag. The client receives none of a buffered body until the stream
	 * ends. A stream that turns out to be larger is sent on from the point
	 * that it reached, without a tag. Event streams (`text/event-stream`),
	 * files, and upgraded connections are never buffered.
	 * @default 0, which buffers no stream
	 */
	collect?: number;
}

/**
 * Adds an `ETag` to the responses of the routes after it, and answers a
 * conditional request with a 304, which has no body, when the client's copy
 * is current:
 *
 * ```ts
 * const app = bartok()
 * 	.use(etag())
 * 	.get("/books/{id}", (ctx) => json(db.book(ctx.params.id)));
 * ```
 *
 * A response with the status 200 to a `GET` or a `HEAD` gets an `ETag`
 * computed from its body (`weakTag()`), unless it already has one.
 * `etag()` then looks for the tag in the request's `If-None-Match`. If the
 * request has no `If-None-Match`, `etag()` compares the response's
 * `Last-Modified` with the request's `If-Modified-Since`.
 *
 * **It saves bandwidth, not work.** By the time there is a tag to compare,
 * the handler has run and the body exists. A handler that knows the
 * version of its data before it creates the response (such as a row's
 * modification time) can save the work too, by checking the request itself.
 *
 * A streamed body gets no computed tag unless `collect` is set. A tag that
 * the route set for a streamed body is still compared.
 *
 * `cache()` does the same for the responses that it caches. With both,
 * `etag()` belongs before the cache. After the cache, `etag()` would turn a
 * response into a 304 before the cache could store it, and the cache never
 * stores a 304.
 */
export function etag(options: EtagOptions = {}) {
	const make =
		options.tag === false
			? undefined
			: typeof options.tag === "function"
				? options.tag
				: weakTag;
	const collect = options.collect ?? 0;

	return chain().afterSerialization((response, ctx) => {
		const { request } = ctx;
		const method = request.method;
		if ((method !== "GET" && method !== "HEAD") || response.status !== 200) {
			return;
		}

		// A response of Bartok's own that has no headers has no tag.
		const said =
			response instanceof BartokResponse
				? response.peekHeaders()
				: response.headers;
		let tag = said?.get("etag") ?? null;

		if (tag === null && make) {
			const body = response.body;
			if (typeof body === "string" || body instanceof Uint8Array) {
				tag = make(body);
				response.headers.set("etag", tag);
			} else if (body !== null && collect > 0 && isCollected(response, body)) {
				return collected(response, body, collect, make, request.headers);
			}
		}

		return compared(response, request.headers, tag);
	});
}

// The 304 for a response whose request has it already, or nothing.
function compared(
	response: SerializedResponse,
	asked: RequestHeaders,
	tag: string | null,
): SerializedResponse | undefined {
	const said =
		response instanceof BartokResponse
			? response.peekHeaders()
			: response.headers;
	const date = httpDate(said?.get("last-modified") ?? null);
	const modified = Number.isNaN(date) ? undefined : date;

	// Nothing to compare by: the request is not asked what it has.
	if (tag === null && modified === undefined) return;
	if (!unchanged(asked, tag ?? undefined, modified)) return;

	discard(response.body);
	return notModified(response);
}

function isCollected(
	response: SerializedResponse,
	body: AsyncIterable<Uint8Array>,
): boolean {
	if (FILE in body || UPGRADE in body) return false;

	const type = response.headers.get("content-type");
	return type === null || !/^text\/event-stream\s*(?:;|$)/i.test(type);
}

// The response with its body read to the end and a tag of that, or, for a
// body that is larger than the limit, with a body that gives what was read
// and goes on from there.
async function collected(
	response: SerializedResponse,
	body: AsyncIterable<Uint8Array>,
	limit: number,
	make: (body: string | Uint8Array) => string,
	asked: RequestHeaders,
): Promise<SerializedResponse> {
	const source = sourceOf(body);
	const chunks: Uint8Array[] = [];
	let size = 0;

	for (;;) {
		const result = await source.next();
		if (result.done) break;

		chunks.push(result.value);
		size += result.value.byteLength;
		if (size > limit) return withBody(response, resumed(chunks, source));
	}

	const bytes = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}

	response = withBody(response, bytes);
	const tag = make(bytes);
	response.headers.set("etag", tag);

	return compared(response, asked, tag) ?? response;
}

interface Source {
	next(): Promise<IteratorResult<Uint8Array, unknown>>;
	/** Cancels a body that will not be read further. */
	stop(): unknown;
}

// A `ReadableStream` is read by a reader: not every platform has it as an
// async iterable.
function sourceOf(body: AsyncIterable<Uint8Array>): Source {
	if (typeof ReadableStream === "function" && body instanceof ReadableStream) {
		const reader = (body as ReadableStream<Uint8Array>).getReader();
		return {
			next: () => reader.read() as Promise<IteratorResult<Uint8Array, unknown>>,
			stop: () => reader.cancel(),
		};
	}

	const iterator = body[Symbol.asyncIterator]();
	return {
		next: () => iterator.next(),
		stop: () => iterator.return?.(),
	};
}

// What was read of a body, and then the rest of it.
function resumed(
	chunks: Uint8Array[],
	source: Source,
): AsyncIterableIterator<Uint8Array> {
	let given = 0;

	return {
		[Symbol.asyncIterator]() {
			return this;
		},

		next() {
			if (given < chunks.length) {
				const value = chunks[given]!;
				// Not held for as long as the rest takes.
				chunks[given++] = undefined!;
				return Promise.resolve({ done: false, value });
			}

			return source.next() as Promise<IteratorResult<Uint8Array>>;
		},

		// For a client that leaves: the body hears of it.
		async return(value?: unknown) {
			given = chunks.length;
			await source.stop();
			return { done: true, value };
		},
	};
}

// The response with another body. One of the Fetch API is made again: its
// body cannot be changed.
function withBody(
	response: SerializedResponse,
	body: ResponseBody,
): SerializedResponse {
	if (response instanceof BartokResponse) {
		response.body = body;
		return response;
	}

	return new BartokResponse(body, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers.entries(),
	});
}

// Lets a body know that it will not be read.
function discard(body: ResponseBody): void {
	if (body === null || typeof body === "string" || body instanceof Uint8Array) {
		return;
	}

	if (typeof ReadableStream === "function" && body instanceof ReadableStream) {
		body.cancel().catch(() => {});
		return;
	}

	const iterator = body as Partial<AsyncIterator<Uint8Array>>;
	if (typeof iterator.return === "function") {
		void Promise.resolve(iterator.return()).catch(() => {});
	}
}
