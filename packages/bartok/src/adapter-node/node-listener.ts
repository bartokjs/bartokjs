import { createReadStream } from "node:fs";
import type { ServerResponse } from "node:http";
import { pipeline, Readable } from "node:stream";
import { pipeline as pipelineAsync } from "node:stream/promises";
import type { Handler } from "../composer.ts";
import type { ResponseHeaders } from "../headers.ts";
import type { BaseContext, RequestOwner } from "../request.ts";
import {
	BartokResponse,
	FILE,
	type FileBody,
	type FileSource,
	type SerializedResponse,
} from "../response.ts";
import {
	NodeRequest,
	type NodeIncoming,
	type NodeOutgoing,
} from "./node-request.ts";

/**
 * Turns a handler into a listener for `node:http`, `node:https` and
 * `node:http2` servers.
 *
 * It has no server of its own: `serve()` has, with a way to close it. Here
 * the promises of `waitUntil` go to the option of that name, and to nobody
 * without it.
 */
export function createNodeListener(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: NodeListenerOptions = {},
): (req: NodeIncoming, res: NodeOutgoing) => void {
	// TODO: Reach the handler's own onUnhandledError.
	const report =
		options.onUnhandledError ?? ((error: unknown) => console.error(error));

	const owner: RequestOwner = {
		waitUntil: options.waitUntil ?? (() => {}),
		reportError: report,
		closingSignal: options.closingSignal,
	};

	const lazyAbort = options.lazyAbort === true;

	// Filling a prepared context is the fastest way in. The handler has to
	// know for it which keys come from here.
	handler.prepare(["request"]);

	return (req, res) => {
		const request = NodeRequest.create(req, res, owner, lazyAbort);
		if (!request) {
			res.statusCode = 400;
			res.end();
			return;
		}

		// The composer turns every error into a response. What can still throw
		// is writing one: the platform checks header names and values here.
		try {
			const ctx = handler.createContext();
			ctx.request = request;
			const result = handler.run(ctx);

			if (result instanceof Promise) {
				result
					.then((response) => {
						// With `lazyAbort` nothing listens, and a response that has
						// been ended no longer says whether the client had left
						// before. So it is looked at now, and the request keeps
						// what it sees. A response that is at hand at once needs no
						// look: nothing can have happened since the request came.
						if (lazyAbort) void request.aborted;
						write(res as ServerResponse, response, report);
					})
					.catch((error: unknown) => {
						fail(res as ServerResponse, error, report);
					});
			} else {
				write(res as ServerResponse, result, report);
			}
		} catch (error) {
			fail(res as ServerResponse, error, report);
		}
	};
}

export interface NodeListenerOptions {
	/**
	 * Attaches no listeners to notice a client going away. `request.aborted`
	 * is then read from the response's state, and the listeners are attached
	 * only when `request.abortSignal` is first read. This saved about 2
	 * percent under load in measurements.
	 *
	 * The cost: a signal that is first read after the client went away has
	 * the default reason, not the original error. Off by default.
	 *
	 * A client that leaves after the response was ended is not an abort, with
	 * the option or without it.
	 */
	lazyAbort?: boolean;
	/**
	 * Receives an error that left no response to send, such as a header that
	 * the platform refused. Defaults to `console.error`.
	 */
	onUnhandledError?: (error: unknown) => void;
	/**
	 * Receives each promise that a request is given with `waitUntil()`, so
	 * that who runs the server can wait for them before it ends. They never
	 * reject. Without it nobody keeps track of them. `serve()` gives this
	 * itself.
	 */
	waitUntil?: (promise: Promise<unknown>) => void;
	/**
	 * What a request has as its `closingSignal`: a signal that is aborted
	 * when the server starts to close. `serve()` gives this itself.
	 */
	closingSignal?: AbortSignal;
}

function write(
	res: ServerResponse,
	response: SerializedResponse,
	report: (error: unknown) => void,
): void {
	res.statusCode = response.status;
	if (response.statusText) res.statusMessage = response.statusText;

	if (response instanceof BartokResponse) {
		const headers = response.peekHeaders();
		if (headers) {
			// Read the storage directly: no sorting and no iterator.
			const flat = headers.flat;
			let cookies: string[] | undefined;
			for (let i = 0; i < flat.length; i += 2) {
				const name = flat[i]!;
				if (name === "set-cookie") {
					(cookies ??= []).push(flat[i + 1]!);
				} else {
					res.setHeader(name, flat[i + 1]!);
				}
			}
			if (cookies) res.setHeader("set-cookie", cookies);
		} else if (response.contentType !== undefined) {
			res.setHeader("content-type", response.contentType);
		}
	} else {
		writeHeaders(res, response.headers);
	}

	const body = response.body;
	if (body === null) {
		res.end();
	} else if (res.req.method === "HEAD") {
		// The headers that a GET would get, and no body.
		if (typeof body === "string") {
			if (!res.hasHeader("content-length")) {
				res.setHeader("content-length", Buffer.byteLength(body));
			}
		} else if (body instanceof Uint8Array) {
			if (!res.hasHeader("content-length")) {
				res.setHeader("content-length", body.byteLength);
			}
		} else {
			discard(body, report);
		}
		res.end();
	} else if (typeof body === "string" || body instanceof Uint8Array) {
		res.end(body);
	} else {
		// The client may have left while the handler ran. A pipeline to a
		// response that is gone is an error on Node 24 and later, and one
		// that leaves its source as it is: a file open, a stream that nobody
		// ends. So the body is told here, and nothing is opened for it.
		//
		// The socket is asked too, for Node 22: it does not destroy a
		// response that has no socket yet when the connection goes, which is
		// one that waits for the response before it on the connection.
		if (res.destroyed || res.req.socket.destroyed) {
			discard(body, report);
			return;
		}

		let readable: Readable;
		if (body instanceof Readable) {
			readable = body;
		} else if (body instanceof ReadableStream) {
			readable = Readable.fromWeb(body);
		} else {
			const source = (body as Partial<FileBody>)[FILE];
			if (source) {
				writeFile(res, source, report);
				return;
			}

			readable = Readable.from(body);
		}

		const unwatch = destroyWithConnection(res, readable);
		pipeline(readable, res, (error) => {
			unwatch?.();
			// A client that goes away before the end is no error: the body is
			// told by being destroyed, which is what the pipeline has done.
			if (error && error.code !== "ERR_STREAM_PREMATURE_CLOSE") {
				try {
					report(error);
				} catch {
					// Nothing sensible is left to do with an error from the
					// reporter.
				}
			}
		});
	}
}

// Lets the source of a body know that nobody is going to read it. What it
// throws at that is reported: left alone, a web stream whose `cancel`
// fails would end the process.
function discard(
	body: AsyncIterable<Uint8Array>,
	report: (error: unknown) => void,
): void {
	let told: Promise<unknown> | undefined;
	if (body instanceof Readable) {
		body.destroy();
	} else if (body instanceof ReadableStream) {
		told = body.cancel();
	} else {
		// A generator that has not started is finished by this without
		// running any of its code. An iterable that is no iterator has not
		// begun anything: a file is one, and is not opened.
		const iterator = body as Partial<AsyncIterator<Uint8Array>>;
		if (typeof iterator.return === "function") {
			// One that is written by hand may give what is no promise.
			told = Promise.resolve(iterator.return());
		}
	}

	told?.catch((error: unknown) => {
		try {
			report(error);
		} catch {
			// Nothing sensible is left to do with an error from the reporter.
		}
	});
}

// Sends a file, or a part of one, by a stream of the file system itself and
// not through the body's iterator.
//
// The response has said how many bytes come, and Node does not hold a
// response to that. So no more than those are read, also when the file has
// grown: what came after them would be read as the next response of the
// connection. And a file that ends before them takes the connection with
// it: ended as it is, the next response would be read as the rest of this
// one.
function writeFile(
	res: ServerResponse,
	source: FileSource,
	report: (error: unknown) => void,
): void {
	const { path, start, end } = source;
	const length = end - start + 1;
	const file = createReadStream(path, { start, end });
	const unwatch = destroyWithConnection(res, file);

	// The response is ended here and not by the pipeline, once it is known
	// that all of it was there. Only the pipeline with a promise can be
	// told so.
	pipelineAsync(file, res, { end: false })
		.then(() => {
			unwatch?.();
			if (file.bytesRead === length) {
				res.end();
				return;
			}

			throw new Error(
				`The file ended before the ${length} bytes that its response says: ${path}`,
			);
		})
		.catch((error: NodeJS.ErrnoException) => {
			unwatch?.();
			// A pipeline that does not end the response does not destroy it.
			res.destroy();
			if (error.code === "ERR_STREAM_PREMATURE_CLOSE") return;
			try {
				report(error);
			} catch {
				// Nothing sensible is left to do with an error from the
				// reporter.
			}
		});
}

// For Node 22, and to go when it is no longer supported. A response that
// waits for the response before it on the connection (the requests were
// pipelined) has no socket yet, and Node 22 does not close such a response
// when the connection goes. A pipeline to it would then wait without end,
// with its source open. So the source is destroyed with the connection,
// which ends the pipeline. Gives what takes the listener off again, and
// nothing for a response that has its socket: that one is closed by Node.
function destroyWithConnection(
	res: ServerResponse,
	source: Readable,
): (() => void) | undefined {
	if (res.socket) return undefined;

	const socket = res.req.socket;
	const onClose = () => source.destroy();
	socket.once("close", onClose);
	return () => socket.off("close", onClose);
}

function writeHeaders(res: ServerResponse, headers: ResponseHeaders): void {
	for (const [name, value] of headers) {
		// Each cookie is its own header line, and iteration gives them one by
		// one under the same name.
		if (name !== "set-cookie") res.setHeader(name, value);
	}

	const cookies = headers.getSetCookie();
	if (cookies.length !== 0) res.setHeader("set-cookie", cookies);
}

// Sends a bare 500 in place of a response that could not be written.
function fail(
	res: ServerResponse,
	error: unknown,
	report: (error: unknown) => void,
): void {
	try {
		report(error);
	} catch {
		// Nothing sensible is left to do with an error from the reporter.
	}

	if (!res.headersSent) {
		for (const name of res.getHeaderNames()) res.removeHeader(name);
		res.statusCode = 500;
		res.statusMessage = "";
	}
	if (!res.writableEnded) res.end();
}
