import type { BartokRequest, OwnWays } from "../request.ts";
import {
	BartokResponse,
	FILE,
	UPGRADE,
	type FileBody,
	type SerializedResponse,
	type UpgradeBody,
} from "../response.ts";

/**
 * Converts a handler's response into the `Response` that a runtime with
 * the Fetch API expects.
 *
 * Throws what `new Response` throws, for a status or a header that the
 * platform rejects, and throws for a Bartok response that was already
 * passed to an adapter. The caller responds to those errors with a bare
 * 500.
 *
 * For a body that is an async iterable, the function reads the first chunk
 * before it creates the `Response`, so it can return a promise. A body
 * that fails before it produces anything gets a bare 500. Once the
 * `Response` is created, its status is final, because a server sends a
 * response's headers with the first part of its body. The promise never
 * rejects. Errors go to `report`, with `ctx`, which identifies the request
 * for the caller. That includes an error in a later chunk, after which the
 * connection is broken.
 *
 * A web stream that the handler created is passed to the platform
 * unchanged, which is the fastest way to send it. The platform handles the
 * stream's failure.
 *
 * @param own The runtime's own ways of sending a response, from its
 * adapter.
 */
export function toWebResponse<Ctx>(
	response: SerializedResponse,
	method: string,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
	own?: OwnWays,
): Response | Promise<Response> {
	// A handler may return one, and then there is nothing to do.
	if (response instanceof Response) return response;

	const status = response.status;
	const init: {
		status: number;
		statusText?: string;
		headers?: [string, string][] | Headers;
		encodeBody?: "manual";
	} = { status };
	if (response.statusText) init.statusText = response.statusText;

	if (response instanceof BartokResponse) {
		if (response.used) {
			throw new TypeError(
				"The response was already sent. A response can only be sent once: create a new one for each request.",
			);
		}
		response.used = true;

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

			// workerd takes the header for the encoding that it is to apply,
			// and would compress a body that the app compressed once more.
			if (own?.encodesBodies && headers.has("content-encoding")) {
				init.encodeBody = "manual";
			}
		} else if (response.contentType !== undefined) {
			init.headers = typeAlone(response.contentType);
		}
	} else {
		// Iteration gives each cookie by itself, under the same name.
		init.headers = [...response.headers];
		if (own?.encodesBodies && response.headers.has("content-encoding")) {
			init.encodeBody = "manual";
		}
	}

	let body:
		| ConstructorParameters<typeof Response>[0]
		| AsyncIterable<Uint8Array> = response.body;
	if (body !== null && typeof body !== "string" && !isBytes(body)) {
		if (
			method === "HEAD" ||
			status === 204 ||
			status === 205 ||
			status === 304
		) {
			// Nobody is going to read it, and a runtime that is given a stream
			// for a HEAD may read it to its end all the same. A response with
			// one of these statuses cannot have a body.
			discard(body as AsyncIterable<Uint8Array>);
			body = null;
		} else if (!(body instanceof ReadableStream)) {
			const upgrade = (body as Partial<UpgradeBody>)[UPGRADE];
			if (upgrade) {
				// Nothing of the response is sent. What comes back is the
				// platform's own answer to an upgrade, or nothing where the
				// platform has the connection by now. Every adapter's `ctx`
				// is the context of the request.
				return upgrade(
					(ctx as { request: BartokRequest }).request,
					response,
				) as Response;
			}

			// A file, where the runtime has a better way to send one.
			const source = (body as Partial<FileBody>)[FILE];
			const sent = source && own?.file?.(source, init);
			if (sent) return sent;

			return streamed(
				body as AsyncIterable<Uint8Array>,
				init,
				(error) => report(error, ctx),
				own?.endsQuietly === true,
			);
		}
	}

	// A response with one of these cannot have a body, not even an empty one.
	if (status === 204 || status === 205 || status === 304) body = null;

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

/**
 * Reports the error, and returns a bare 500 in place of a response that
 * could not be created.
 */
export function fail<Ctx>(
	error: unknown,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
): Response {
	try {
		report(error, ctx);
	} catch {
		// Nothing sensible is left to do with an error from the reporter.
	}

	return new Response(null, { status: 500 });
}

/**
 * Errors of response bodies that were reported here and also passed to the
 * platform, for a server that receives them again from the platform.
 */
export const reportedErrors: WeakSet<object> = new WeakSet();

// The response for a body that is an async iterable, once its first chunk
// is there. Never rejects.
async function streamed(
	body: AsyncIterable<Uint8Array>,
	init: ResponseInit,
	report: (error: unknown) => void,
	quietly: boolean,
): Promise<Response> {
	let iterator: AsyncIterator<Uint8Array>;
	let first: IteratorResult<Uint8Array>;
	try {
		iterator = body[Symbol.asyncIterator]();
		first = await iterator.next();
	} catch (error) {
		// Nothing was sent, so this can still be said.
		return fail(error, report, undefined);
	}

	try {
		return new Response(
			first.done ? null : toStream(iterator, first.value, report, quietly),
			init,
		);
	} catch (error) {
		// A status or a header that the platform refuses.
		// And the body is told that nobody is going to read the rest.
		if (!first.done) {
			void Promise.resolve()
				.then(() => iterator.return?.())
				.catch(() => {});
		}
		return fail(error, report, undefined);
	}
}

// A stream of a chunk that is there and of those that an iterator still
// has. Written out, since the least of the runtimes has no
// `ReadableStream.from` and does not take an iterable as a body.
function toStream(
	iterator: AsyncIterator<Uint8Array>,
	first: Uint8Array,
	report: (error: unknown) => void,
	quietly: boolean,
): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(first);
		},
		async pull(controller) {
			let result: IteratorResult<Uint8Array>;
			try {
				result = await iterator.next();
			} catch (error) {
				// The status is sent: all that is left is a connection that
				// breaks, so that the client does not take what it has for
				// the whole.
				try {
					report(error);
				} catch {
					// Nothing sensible is left to do with an error from the
					// reporter.
				}

				if (quietly) {
					// The runtime would print the error and give it to nobody
					// (Bun). It prints nothing when there is none.
					controller.error();
				} else {
					// Deno gives it to the `onError` of the server.
					if (typeof error === "object" && error !== null) {
						reportedErrors.add(error);
					}
					controller.error(error);
				}

				return;
			}

			if (result.done) {
				controller.close();
			} else {
				controller.enqueue(result.value);
			}
		},
		async cancel(reason) {
			// The client went away, or the runtime gave up on the response.
			try {
				await iterator.return?.(reason);
			} catch (error) {
				// What a body throws when it is told to stop would go to the
				// runtime, which tells nobody.
				try {
					report(error);
				} catch {
					// Nothing sensible is left to do with an error from the
					// reporter.
				}
			}
		},
	});
}

/**
 * Calls an adapter's `onNoRoute` for a request that no route matched, with
 * the plain response that it replaces, and returns the result as the
 * adapter's function returns it. A promise that rejects becomes a bare 500,
 * and its error is reported. The caller must catch what this function
 * throws, as with `toWebResponse()`.
 */
export function handOn<T, Ctx>(
	response: SerializedResponse,
	method: string,
	ask: (plain: Response) => T | PromiseLike<T>,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
	own?: OwnWays,
): T | Response | Promise<T | Response> {
	// The plain answer is made whether it is looked at or not: its status
	// is what tells a path that nothing has from a method that a path's
	// routes do not have.
	const plain = toWebResponse(response, method, report, ctx, own);
	if (plain instanceof Promise) {
		// Only when a hook has given the plain answer a body that streams.
		return plain.then(ask).catch((error: unknown) => fail(error, report, ctx));
	}

	const handed = ask(plain);
	// Whatever has a `then` is waited for, as in the run.
	return typeof (handed as { then?: unknown } | null | undefined)?.then ===
		"function"
		? Promise.resolve(handed).catch((error: unknown) =>
				fail(error, report, ctx),
			)
		: (handed as T);
}
