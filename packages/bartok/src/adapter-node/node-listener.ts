import type { ServerResponse } from "node:http";
import { pipeline, Readable } from "node:stream";
import { setImmediate } from "node:timers";
import type { Handler } from "../composer.ts";
import type { ResponseHeaders } from "../headers.ts";
import type { Adapter, BaseContext, RequestOwner } from "../request.ts";
import { BartokResponse, type SerializedResponse } from "../response.ts";
import {
	NodeRequest,
	type NodeIncoming,
	type NodeOutgoing,
} from "./node-request.ts";

/**
 * Turns a handler into a listener for `node:http`, `node:https` and
 * `node:http2` servers.
 *
 * This is a first, minimal version, enough to measure with. It has no server
 * lifecycle: `waitUntil` promises are not tracked, and reported errors go to
 * the console.
 */
export function createNodeListener(
	handler: Handler<BaseContext, SerializedResponse, any>,
	options: NodeListenerOptions = {},
): (req: NodeIncoming, res: NodeOutgoing) => void {
	// TODO: Reach the handler's own onUnhandledError.
	const report =
		options.onUnhandledError ?? ((error: unknown) => console.error(error));

	const adapter: Adapter & RequestOwner = {
		name: "node-http",
		waitUntil() {
			// TODO: Keep track of these for a graceful shutdown.
		},
		reportError: report,
	};

	const lazyAbort = options.lazyAbort === true;

	// Filling a prepared context is the fastest way in, but it needs the
	// handler to have been created with `baseKeys`.
	let inPlace = true;
	try {
		handler.createContext();
	} catch {
		inPlace = false;
	}

	const listener = (req: NodeIncoming, res: NodeOutgoing): void => {
		const request = NodeRequest.create(req, res, adapter, lazyAbort);
		if (!request) {
			res.statusCode = 400;
			res.end();
			return;
		}

		// The composer turns every error into a response. What can still throw
		// is writing one: the platform checks header names and values here.
		try {
			let result: SerializedResponse | Promise<SerializedResponse>;
			if (inPlace) {
				const ctx = handler.createContext();
				ctx.request = request;
				result = handler.run(ctx);
			} else {
				result = handler({ request });
			}

			if (result instanceof Promise) {
				result
					.then((response) => {
						write(res as ServerResponse, response);
					})
					.catch((error: unknown) => {
						fail(res as ServerResponse, error, report);
					});
			} else {
				write(res as ServerResponse, result);
			}
		} catch (error) {
			fail(res as ServerResponse, error, report);
		}
	};

	if (!options.defer) return listener;

	return (req, res) => {
		setImmediate(listener, req, res);
	};
}

export interface NodeListenerOptions {
	/**
	 * Handles each request one turn of the event loop later. With many busy
	 * connections, Node then reads every waiting request before any handler
	 * runs, which raised throughput by a tenth or more in measurements. With
	 * few connections it only adds a few microseconds to each request. Off by
	 * default.
	 */
	defer?: boolean;
	/**
	 * Attaches no listeners to notice a client going away. `request.aborted`
	 * is then read from the response's state, and the listeners are attached
	 * only when `request.abortSignal` is first read. This saved about 2
	 * percent under load in measurements.
	 *
	 * The cost: a signal that is first read after the client went away has
	 * the default reason, not the original error. Off by default.
	 */
	lazyAbort?: boolean;
	/**
	 * Receives an error that left no response to send, such as a header that
	 * the platform refused. Defaults to `console.error`.
	 */
	onUnhandledError?: (error: unknown) => void;
}

function write(res: ServerResponse, response: SerializedResponse): void {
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
	} else if (typeof body === "string" || body instanceof Uint8Array) {
		res.end(body);
	} else {
		let readable: Readable;
		if (body instanceof Readable) {
			readable = body;
		} else if (body instanceof ReadableStream) {
			readable = Readable.fromWeb(body);
		} else {
			readable = Readable.from(body);
		}

		pipeline(readable, res, (error) => {
			// TODO: Report through the request.
			if (error) console.error(error);
		});
	}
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
