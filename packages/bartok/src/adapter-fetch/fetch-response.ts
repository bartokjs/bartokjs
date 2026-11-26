import { BartokResponse, type SerializedResponse } from "../response.ts";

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
		headers?: [string, string][];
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
			init.headers = [["content-type", response.contentType]];
		}
	} else {
		// Iteration gives each cookie by itself, under the same name.
		init.headers = [...response.headers];
	}

	let body = response.body;
	if (body !== null && typeof body !== "string" && !isBytes(body)) {
		if (method === "HEAD") {
			// Nobody is going to read it, and a runtime that is given a stream
			// for a HEAD may read it to its end all the same.
			discard(body);
			body = null;
		} else if (!(body instanceof ReadableStream)) {
			body = toStream(body);
		}
	}

	// A response with one of these cannot have a body, not even an empty one.
	if (status === 204 || status === 205 || status === 304) body = null;

	return new Response(body as ConstructorParameters<typeof Response>[0], init);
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
