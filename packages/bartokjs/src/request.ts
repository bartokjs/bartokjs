import type { Awaitable, Handler } from "./composer.ts";
import type { FileSource, SerializedResponse } from "./response.ts";

/**
 * An incoming HTTP request, the same on every platform Bartok runs on.
 *
 * It is modeled on the Fetch API's `Request` but is not one. A member with
 * a Fetch API name behaves the same or more strictly. A member that behaves
 * differently has a different name.
 *
 * The body readers are low-level and single-use. Prefer a body parser plugin
 * over reading the body directly.
 */
export interface BartokRequest {
	// --- Platform ---

	/**
	 * The adapter that created the request, with its platform-specific
	 * objects: those that the platform passed for this request. Its `name`
	 * identifies the adapter and narrows the type:
	 *
	 * ```ts
	 * const adapter = ctx.request.adapter;
	 * if (adapter.name === "node-http") adapter.req.socket.setNoDelay(true);
	 * ```
	 *
	 * Code that uses `adapter` runs only on that adapter's platform. The type
	 * includes the adapters whose modules the program imports. For an adapter
	 * that the program does not import, import its types (`import type {} from
	 * "bartokjs/node"`).
	 */
	readonly adapter: Adapter;

	// --- Request line and headers ---

	/** The HTTP method as sent, for example `"GET"`. */
	readonly method: string;

	/** The request headers. They cannot be changed. */
	readonly headers: RequestHeaders;

	// --- URL parts ---

	/**
	 * The path in canonical form, without the query string. It always starts
	 * with `/`. Dot segments are resolved, and percent-encoding has a single
	 * spelling (see `parseRequestTarget`), so this is the form to route by
	 * and to look up files with. It is still percent-encoded.
	 *
	 * Requests that match the same route can have different paths. The
	 * router ignores trailing slashes and `path` keeps them, so `/admin`,
	 * `/admin/`, and `/admin//` match the same route with three paths.
	 * `ctx.route.pattern` is the same for every request that matches a route.
	 */
	readonly path: string;

	/**
	 * The path that the request was sent with, in the same form. Equals
	 * `path` unless the request was rewritten.
	 */
	readonly originalPath: string;

	/**
	 * Replaces the request's path in place. From then on, `path` and
	 * `toURL()` have the new path, and `originalPath` keeps the original
	 * path. The query string does not change.
	 *
	 * Does not route the request again. In a route's hook or handler, return
	 * `rewrite(path)` instead, which also routes the request again.
	 * `request.rewrite()` is for code that runs before the request is routed.
	 *
	 * @param path The new path, without a query string. It is converted to
	 * canonical form.
	 * @throws {TypeError} If `path` is not a valid request path.
	 */
	rewrite(path: string): void;

	/**
	 * The query string as sent, including the leading `?`, or the empty string
	 * when there is none.
	 */
	readonly queryString: string;

	/**
	 * The connection's scheme, without a colon. It comes from the server,
	 * never from what the client claims.
	 *
	 * When the server is configured with its public origin or its trusted
	 * proxies (the `origin` and `proxy` options of an adapter and of
	 * `serve()`), it is the public scheme: the origin's scheme, or the scheme
	 * that a trusted proxy reports.
	 */
	readonly scheme: "http" | "https";

	/**
	 * The host that the client requested, with the port if it sent one,
	 * exactly as sent. It is not validated or normalized and can be empty.
	 * Check it before trusting it, or use `toURL()`.
	 *
	 * When the server is configured with its public origin or its trusted
	 * proxies, it is the `origin`'s host, or the host that a trusted proxy
	 * reports.
	 */
	readonly rawHost: string;

	/**
	 * Builds a `URL` for this request, or returns `null` when `rawHost` is not
	 * a valid host. Each call returns a new object. Its `pathname` equals
	 * `path`.
	 */
	toURL(): URL | null;

	/**
	 * The address of the peer: the client, or the proxy in front of the
	 * server if there is one. An IP address without a port, or `null` when
	 * the platform does not provide one (a Unix socket has none). It comes
	 * from the platform, never from a header that a client can set.
	 *
	 * When the server is configured with trusted proxies (the `proxy`
	 * option), it is the client's address as the proxies report it: the
	 * nearest address that is not a trusted proxy. The peer's address is then
	 * available from the platform, through `adapter`.
	 */
	readonly remoteAddress: string | null;

	// --- Lifecycle ---

	/**
	 * Whether the client disconnected before the response was finished.
	 * Always `false` on a platform that does not report disconnects.
	 */
	readonly aborted: boolean;

	/**
	 * Aborts when the client disconnects before the response is finished.
	 * `undefined` on a platform that does not report disconnects, which
	 * `fetch()` and similar APIs treat as no signal.
	 *
	 * An error that the signal's reason causes and that nothing handles is
	 * not reported as an unhandled error. See {@link RequestAbortedError}.
	 */
	readonly abortSignal: AbortSignal | undefined;

	/**
	 * The reason of `abortSignal`, if the signal was read and has aborted,
	 * and `undefined` otherwise. Reading it never creates the signal. A
	 * request without this member is asked for its `abortSignal` instead.
	 * For the packages themselves.
	 */
	readonly "~abortReason"?: unknown;

	// --- Body ---

	/** Whether the body has been read. */
	readonly bodyUsed: boolean;

	/**
	 * The body as a stream of byte chunks. Reading the stream uses the body,
	 * as `bytes()` and `text()` do, and they throw after it. Once one of them
	 * or `toWebRequest()` has read the body, reading the stream fails with a
	 * `TypeError`. If the client disconnects before the whole body arrived,
	 * reading the stream fails with a {@link RequestAbortedError}.
	 */
	readonly stream: AsyncIterable<Uint8Array>;

	/**
	 * Reads the whole body into a byte array.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * The limit applies while reading from the stream. A body that was
	 * already buffered is returned as it is.
	 * @throws {TypeError} If the body has already been read.
	 * @throws {RangeError} If the body is larger than `maxSize`. A response,
	 * such as a 413, can still be sent to the request.
	 * @throws {RequestAbortedError} If the client disconnected before the
	 * whole body arrived.
	 */
	bytes(maxSize: number): Awaitable<Uint8Array>;

	/**
	 * Reads the whole body and decodes it as UTF-8.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * The limit applies while reading from the stream. A body that was
	 * already buffered is returned as it is.
	 * @throws {TypeError} If the body has already been read.
	 * @throws {RangeError} If the body is larger than `maxSize`. A response,
	 * such as a 413, can still be sent to the request.
	 * @throws {RequestAbortedError} If the client disconnected before the
	 * whole body arrived.
	 */
	text(maxSize: number): Awaitable<string>;

	/**
	 * Converts the request into a Fetch API `Request`, and reads the body.
	 *
	 * With a path, the `Request`'s URL is built from `scheme`, `rawHost`, the
	 * given path, and `queryString`. Pass a path for a handler that is
	 * mounted under a prefix and expects its paths without the prefix, or
	 * pass `path` for a handler that needs the path that the request was
	 * routed by. The path is used as it is, so it must be in canonical form,
	 * as `path` and any part of it are.
	 *
	 * Without a path, a runtime with the Fetch API returns its own request,
	 * with the runtime's URL. That URL can differ from the path that the
	 * request was routed by: after a rewrite, and on Deno for a `Host` header
	 * that is not a valid host.
	 *
	 * @throws {TypeError} If the body has already been read, if `rawHost` is
	 * not a valid host, or if the Fetch API rejects the method.
	 */
	toWebRequest(path?: string): Request;

	// --- Provided by the server ---

	/**
	 * Keeps the server alive until `promise` settles, for work that outlives
	 * the response. A rejection is passed to `reportError`.
	 *
	 * Call it while the request is being handled (in a handler or a hook, or
	 * from a body while it is sent), or while a promise that it was given
	 * earlier is pending. A later call, such as from a timer after the
	 * response, does not work on every platform. A Cloudflare worker has
	 * stopped by then, and Fastly Compute's event throws.
	 */
	waitUntil(promise: Promise<unknown>): void;

	/**
	 * Reports an error that was caught and recovered from, so that it goes
	 * where unhandled errors go.
	 */
	reportError(error: unknown): void;

	/**
	 * Aborts when the server starts to close, before it waits for the
	 * requests in progress. A long-running response (server-sent events, a
	 * long poll) ends itself when the signal aborts. `undefined` when nothing
	 * provides the signal. `serve()` provides it, and so does an adapter that
	 * is given a `closingSignal`.
	 */
	readonly closingSignal: AbortSignal | undefined;
}

/**
 * The error that reading a request's body throws when the client
 * disconnected before the whole body arrived. `bytes()`, `text()`, and
 * `stream` of a request throw it on every platform, and so do the body
 * parsers. `cause` is the platform's own error, if there was one.
 *
 * A run that fails with this error is not a failure of the server. The
 * `onError` hooks and the cleanups run as for any error. The error is not
 * reported to `onUnhandledError`, and the response, which no client
 * receives, is an empty 499 instead of the 500.
 *
 * The same applies to a run that fails with the reason of the request's
 * `abortSignal`, or with an error whose `cause` is that reason: what a
 * `fetch()` or a timer throws that was given the signal.
 */
export class RequestAbortedError extends Error {
	constructor(cause?: unknown) {
		super(
			"The client disconnected before the request body was read",
			cause === undefined ? undefined : { cause },
		);
		this.name = "RequestAbortedError";
	}
}

/**
 * Returns whether an error is the result of the client's disconnecting: a
 * {@link RequestAbortedError}, or the reason that the request's signal
 * aborted with, or an error whose `cause` is one of the two.
 */
export function isClientAbort(error: unknown, request: BartokRequest): boolean {
	if (error instanceof RequestAbortedError) return true;

	const cause = (error as { cause?: unknown } | null | undefined)?.cause;
	if (cause instanceof RequestAbortedError) return true;

	// A request of an adapter that does not have the member is asked for
	// its signal, which may create one.
	const reason =
		"~abortReason" in request
			? request["~abortReason"]
			: request.abortSignal?.reason;

	return reason !== undefined && (error === reason || cause === reason);
}

/**
 * Request headers. The Fetch API's `Headers` satisfies this interface, which
 * leaves out the methods that change headers.
 */
export interface RequestHeaders {
	/** The value of a header, or `null`. Names are case-insensitive. */
	get(name: string): string | null;
	has(name: string): boolean;
	forEach(callback: (value: string, name: string, headers: this) => void): void;
	keys(): IterableIterator<string>;
	values(): IterableIterator<string>;
	entries(): IterableIterator<[string, string]>;
	[Symbol.iterator](): IterableIterator<[string, string]>;
}

/**
 * Values of `request.adapter`, by the adapter's name. An adapter's module
 * adds its entry, so a program has the types of the adapters that it
 * imports and no others. A program does not need the types of a platform
 * that it does not run on.
 *
 * Each entry has a `name` that equals its key. The name identifies the
 * adapter, not the runtime. `"node-http"` is the adapter for the
 * `node:http` API, which also runs on Bun and Deno.
 */
export interface Adapters {}

/**
 * A request's adapter: one of the entries of {@link Adapters}, distinguished
 * by `name`. In a program that imports no adapter, an object with only a
 * `name`.
 */
export type Adapter = [keyof Adapters] extends [never]
	? { readonly name: string }
	: Adapters[keyof Adapters];

/**
 * Returns a client's address in the form that an adapter reports. The
 * system reports the address of an IPv4 client of a dual-stack server as
 * `::ffff:203.0.113.7`. `clientAddress()` returns `203.0.113.7`, which is
 * the address that the same client has on an IPv4 server, and the form in
 * which address lists are written.
 */
export function clientAddress(address: string): string {
	return address.startsWith("::ffff:") && address.includes(".", 7)
		? address.slice(7)
		: address;
}

/**
 * A runtime's own ways of creating a Fetch API response. The runtime's
 * adapter provides them, or the entry that the package's export conditions
 * select. No code checks at run time which runtime it is on.
 */
export interface OwnWays {
	/**
	 * The runtime's name, for code outside the core that needs it. A request
	 * of the handler for any runtime with the Fetch API reports it in its
	 * `adapter`.
	 */
	runtime?: "bun" | "deno" | "workerd";
	/**
	 * Creates a response for a file body, on a runtime that sends files
	 * better than as a stream of chunks. Returns `undefined` for a file that
	 * the runtime cannot send this way, and the file is then streamed.
	 * Throws what `new Response` throws, without leaving anything open.
	 */
	file?: (source: FileSource, init: ResponseInit) => Response | undefined;
	/**
	 * Whether a stream whose body failed ends without an error. For a
	 * runtime that prints the error that a stream ends with and does not
	 * pass it on. Otherwise, the stream ends with the error.
	 */
	endsQuietly?: boolean;
	/**
	 * Whether the runtime compresses the body of a response that has a
	 * `content-encoding` header itself, as workerd does. A response with the
	 * header is then created with `encodeBody: "manual"`, and its body is
	 * sent unchanged: on every other runtime, the header describes the body
	 * that the app created.
	 */
	encodesBodies?: boolean;
}

/**
 * Internal services that an adapter provides for the requests that it
 * creates. The request's own `waitUntil()` and `reportError()` are the
 * public API.
 */
export interface RequestOwner {
	/**
	 * Keeps the server alive until `promise` settles. The given promise
	 * never rejects.
	 */
	waitUntil(promise: Promise<unknown>): void;
	/** Receives the errors reported for a request. */
	reportError(error: unknown, request: BartokRequest): void;
	/**
	 * Aborts when the server starts to close. `undefined` when nothing
	 * provides the signal.
	 */
	closingSignal?: AbortSignal;
	/**
	 * The handler that handles the requests. A request that is sent into the
	 * app from inside it (`dispatch()`) goes to this handler. A request
	 * exposes the handler under {@link HANDLER}.
	 */
	handler?: Handler<BaseContext, SerializedResponse, any>;
	/**
	 * The runtime's own ways of creating a response, for a request that is
	 * sent into the app from inside it, so that its response is created as
	 * the adapter creates its own. A request exposes them under
	 * {@link OWN_WAYS}.
	 */
	own?: OwnWays;
}

/**
 * Key under which a request of a Fetch API adapter exposes its runtime's
 * own ways of creating a response (`OwnWays`). For adapters, as
 * {@link HANDLER} is.
 */
export const OWN_WAYS: unique symbol = Symbol.for("bartok.ownWays");

/**
 * Key under which a request exposes the handler that handles it, so that
 * another request can be sent into the same app from inside it
 * (`dispatch()`). The adapters' request classes have a getter with this
 * key. A request without the getter cannot send such a request. For
 * adapters, and not part of a program's API.
 */
export const HANDLER: unique symbol = Symbol.for("bartok.handler");

/** The context every handler starts with. */
export interface BaseContext {
	request: BartokRequest;
}

/**
 * Values that `serve()` and the adapters accept: a handler, or an object
 * whose `createHandler()` takes no arguments, such as an app.
 */
export type Servable =
	| Handler<BaseContext, SerializedResponse, any>
	| { createHandler(): Handler<BaseContext, SerializedResponse, any> };

/**
 * Returns the handler of a value that `serve()` or an adapter was given: the
 * handler itself, or the handler that the value's `createHandler()` creates.
 * For adapters.
 */
export function handlerOf(
	app: Servable,
): Handler<BaseContext, SerializedResponse, any> {
	return typeof app === "function" ? app : app.createHandler();
}
