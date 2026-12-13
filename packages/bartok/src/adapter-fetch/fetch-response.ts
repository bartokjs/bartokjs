import type { BartokRequest } from "../request.ts";
import {
	BartokResponse,
	FILE,
	UPGRADE,
	type FileBody,
	type SerializedResponse,
	type UpgradeBody,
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
 * platform refuses, and for a response of Bartok that was given to an
 * adapter before. The caller answers that with a bare 500.
 *
 * A body that is an async iterable is asked for its first chunk before the
 * `Response` is made, which is why a promise may come back: a body that
 * fails before it has given anything is answered with a bare 500, and once
 * there is a `Response` its status is said. Nothing is sent later for it:
 * a server sends the headers of a response with the first of its body. The
 * promise never rejects. What fails is given to `report`, with `ctx`, which
 * is whatever the caller has to say which request it was, also when it is
 * a later chunk, where all that is left is to break the connection.
 *
 * A web stream that the handler made is given to the platform as it is,
 * which is the fastest way for it: what it does when it fails is the
 * platform's.
 */
export function toWebResponse<Ctx>(
	response: SerializedResponse,
	method: string,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
): Response | Promise<Response> {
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
		if (response.used) {
			throw new TypeError(
				"The response was sent before. A response is for one request: make one each time.",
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

			const source = (body as Partial<FileBody>)[FILE];
			if (source && typeof Bun !== "undefined") {
				// A file, where the platform has a better way to send one.
				const whole = Bun.file(source.path);
				body = source.whole ? whole : whole.slice(source.start, source.end + 1);
			} else if (source && source.whole && typeof Deno !== "undefined") {
				// A whole file on Deno. It is opened here and not when it is
				// read: this response is about to be sent. A part of a file is
				// read as any stream is.
				const file = Deno.openSync(source.path);
				opened = file;
				body = file.readable;
			} else {
				return streamed(body as AsyncIterable<Uint8Array>, init, (error) =>
					report(error, ctx),
				);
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

/**
 * A bare 500 in place of a response that could not be made, with the error
 * reported.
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
 * The errors of bodies that were reported here and that the platform is
 * told as well, for a server that hears of them again from the platform.
 */
export const reportedErrors: WeakSet<object> = new WeakSet();

// The response for a body that is an async iterable, once its first chunk
// is there. Never rejects.
async function streamed(
	body: AsyncIterable<Uint8Array>,
	init: ResponseInit,
	report: (error: unknown) => void,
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
			first.done ? null : toStream(iterator, first.value, report),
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

				if (typeof Bun !== "undefined") {
					// Bun prints an error that a stream ends with and gives it
					// to nobody. It prints nothing when there is none.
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
 * Asks an `onNoRoute` of an adapter about a request that no route took,
 * with the plain answer that it is asked in place of, and gives what it
 * says as the function of the adapter returns it: a promise that rejects
 * is a bare 500, and reported. What is thrown here is the caller's to
 * catch, as what `toWebResponse` throws is.
 */
export function handOn<T, Ctx>(
	response: SerializedResponse,
	method: string,
	ask: (plain: Response) => T | PromiseLike<T>,
	report: (error: unknown, ctx: Ctx) => void,
	ctx: Ctx,
): T | Response | Promise<T | Response> {
	// The plain answer is made whether it is looked at or not: its status
	// is what tells a path that nothing has from a method that a path's
	// routes do not have.
	const plain = toWebResponse(response, method, report, ctx);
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
