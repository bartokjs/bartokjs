import {
	BartokResponse,
	FILE,
	type FileBody,
	type SerializedResponse,
} from "../response.ts";

// Bun's own way to a file: a blob that is not read until it is sent, and
// that Bun sends without reading it into the program.
declare const Bun: { file(path: string): Blob } | undefined;

// Deno's: a file that is open, with a stream of its own that Deno sends
// without the program reading it, and closes when it is at its end.
declare const Deno:
	| {
			openSync(path: string): {
				readonly readable: ReadableStream<Uint8Array>;
				close(): void;
			};
	  }
	| undefined;

/**
 * Turns a response of a handler into the `Response` that a runtime with the
 * Fetch API wants.
 *
 * It throws what `new Response` throws, for a status or a header that the
 * platform refuses. The caller answers that with a bare 500.
 */
export function toWebResponse(
	response: SerializedResponse,
	method: string,
): Response {
	// A handler may return one, and then there is nothing to do.
	if (response instanceof Response) return response;

	const status = response.status;
	const init: {
		status: number;
		statusText?: string;
		headers?: [string, string][] | Headers;
	} = { status };
	if (response.statusText) init.statusText = response.statusText;

	if (response instanceof BartokResponse) {
		const headers = response.peekHeaders();
		if (headers) {
			// Read the storage directly: no sorting and no iterator. Pairs keep
			// each cookie a header of its own.
			const flat = headers.flat;
			const pairs: [string, string][] = [];
			for (let i = 0; i < flat.length; i += 2) {
				pairs.push([flat[i]!, flat[i + 1]!]);
			}
			init.headers = pairs;
		} else if (response.contentType !== undefined) {
			init.headers = typeAlone(response.contentType);
		}
	} else {
		// Iteration gives each cookie by itself, under the same name.
		init.headers = [...response.headers];
	}

	let body:
		ConstructorParameters<typeof Response>[0] | AsyncIterable<Uint8Array> =
		response.body;
	// A file that was opened here, for the case that no response is made.
	let opened: { close(): void } | undefined;
	if (body !== null && typeof body !== "string" && !isBytes(body)) {
		if (method === "HEAD") {
			// Nobody is going to read it, and a runtime that is given a stream
			// for a HEAD may read it to its end all the same.
			discard(body as AsyncIterable<Uint8Array>);
			body = null;
		} else if (!(body instanceof ReadableStream)) {
			const source = (body as Partial<FileBody>)[FILE];
			if (source && typeof Bun !== "undefined") {
				// A file, where the platform has a better way to send one.
				const whole = Bun.file(source.path);
				body =
					source.start === undefined
						? whole
						: whole.slice(source.start, source.end! + 1);
			} else if (
				source &&
				source.start === undefined &&
				typeof Deno !== "undefined" &&
				status !== 204 &&
				status !== 205 &&
				status !== 304
			) {
				// A whole file on Deno. It is opened here and not when it is
				// read: this response is about to be sent. A part of a file is
				// read as any stream is.
				const file = Deno.openSync(source.path);
				opened = file;
				body = file.readable;
			} else {
				body = toStream(body as AsyncIterable<Uint8Array>);
			}
		}
	}

	// A response with one of these cannot have a body, not even an empty one.
	if (status === 204 || status === 205 || status === 304) body = null;

	if (opened) {
		try {
			return new Response(
				body as ConstructorParameters<typeof Response>[0],
				init,
			);
		} catch (error) {
			opened.close();
			throw error;
		}
	}

	return new Response(body as ConstructorParameters<typeof Response>[0], init);
}

// The headers of a response that has a content type and nothing else,
// which is most responses: one `Headers` for each type, given to every
// such response. A `Response` copies the headers that it is given, so
// nothing that is done to a response reaches these. On Bun that copy costs
// 0.33 µs, where pairs made for the response cost 0.79 µs and an object
// 0.59 µs.
const TYPES_KEPT = 64;
const types = new Map<string, Headers>();

function typeAlone(contentType: string): Headers {
	let headers = types.get(contentType);
	if (!headers) {
		headers = new Headers([["content-type", contentType]]);
		// A content type can be made up for each response. Those are not
		// kept without end.
		if (types.size < TYPES_KEPT) types.set(contentType, headers);
	}

	return headers;
}

function isBytes(value: object): value is Uint8Array {
	return value instanceof Uint8Array;
}

// Lets the source of a body know that it will not be read.
function discard(body: AsyncIterable<Uint8Array>): void {
	if (body instanceof ReadableStream) {
		body.cancel().catch(() => {});
	} else {
		// A generator that has not started is finished by this without
		// running any of its code.
		const iterator = body as Partial<AsyncIterator<Uint8Array>>;
		if (typeof iterator.return === "function") {
			iterator.return().catch(() => {});
		}
	}
}

// A stream of the chunks of an async iterable. Written out, since the least
// of the runtimes has no `ReadableStream.from` and does not take an
// iterable as a body.
function toStream(body: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
	let iterator: AsyncIterator<Uint8Array> | undefined;

	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			iterator ??= body[Symbol.asyncIterator]();
			const { done, value } = await iterator.next();
			if (done) {
				controller.close();
			} else {
				controller.enqueue(value);
			}
		},
		async cancel(reason) {
			// The client went away, or the runtime gave up on the response.
			await (iterator ?? body[Symbol.asyncIterator]()).return?.(reason);
		},
	});
}
