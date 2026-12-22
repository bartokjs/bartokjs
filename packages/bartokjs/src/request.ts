import type { Awaitable, Handler } from "./composer.ts";
import type { FileSource, SerializedResponse } from "./response.ts";

/**
 * An incoming HTTP request, the same on every platform Bartok runs on.
 *
 * It is modeled on the Fetch API's `Request` but is not one. Where a member
 * has a Fetch name it behaves the same or more strictly; anything that
 * behaves differently has a different name.
 *
 * The body readers are low-level and single-use. Prefer a body parser plugin
 * over reading the body directly.
 */
export interface BartokRequest {
	// --- Platform ---

	/**
	 * The adapter that created this request, with what only its platform
	 * has: the objects that the platform itself handed over for this request.
	 * Its `name` tells which it is, and the type follows:
	 *
	 * ```ts
	 * const adapter = ctx.request.adapter;
	 * if (adapter.name === "node-http") adapter.req.socket.setNoDelay(true);
	 * ```
	 *
	 * Code that uses it runs on that platform alone. The type knows the
	 * adapters whose modules the program imports, so for an adapter that is
	 * only named here, import its types (`import type {} from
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
	 * with `/`. Dot segments are resolved and percent-encoding has one spelling
	 * (see `parseRequestTarget`), so this is the form to route and to look up
	 * files with. It is still percent-encoded.
	 *
	 * It is not one string for each route: the router does not look at
	 * slashes at the end, and they are kept here, so `/admin`, `/admin/` and
	 * `/admin//` reach the same route with three paths. What is to be the
	 * same for every request of a route is `ctx.route.pattern`.
	 */
	readonly path: string;

	/**
	 * The path that came with the request, in the same form. It is `path`
	 * unless the request was rewritten.
	 */
	readonly originalPath: string;

	/**
	 * Makes another path the path of this request, in place: `path` and
	 * `toURL()` have the new one from then on, and `originalPath` keeps the
	 * one that came. The query string stays.
	 *
	 * It does not route the request again, so it is not what a hook or a
	 * handler of a route is after: return `rewrite(path)` there, which does
	 * both. This is for what has the request before it is routed.
	 *
	 * @param path The new path, without a query string. It is brought to
	 * canonical form.
	 * @throws {TypeError} for what cannot be the path of a request.
	 */
	rewrite(path: string): void;

	/**
	 * The query string as sent, including the leading `?`, or the empty string
	 * when there is none.
	 */
	readonly queryString: string;

	/**
	 * The scheme of the connection, without a colon. It comes from the server
	 * and never from what the client claims.
	 *
	 * For a server that was told where it stands (the options `origin` and
	 * `proxy` of an adapter and of `serve()`), it is the scheme that the
	 * public came by: that of the origin, or what a proxy that is believed
	 * says.
	 */
	readonly scheme: "http" | "https";

	/**
	 * The host the client asked for, with the port if it sent one, exactly as
	 * sent. It is not validated or normalized and may be empty: check it
	 * before trusting it, or use `toURL()`.
	 *
	 * For a server that was told where it stands, it is the host of the
	 * `origin`, or what a proxy says that is believed for the host.
	 */
	readonly rawHost: string;

	/**
	 * Builds a `URL` for this request, or returns `null` when `rawHost` is not
	 * a valid host. Each call returns a new object. Its `pathname` equals
	 * `path`.
	 */
	toURL(): URL | null;

	/**
	 * The address of what connected: the client, or the proxy in front of the
	 * server when there is one. An IP address without a port, or `null` when
	 * the platform does not say (a Unix socket has none). It comes from the
	 * platform and never from a header that a client can set.
	 *
	 * For a server that was told which proxies to believe (the option
	 * `proxy`), it is the address of the client as they say it: the nearest
	 * one that is no proxy of those. What connected is then asked of the
	 * platform, through `adapter`.
	 */
	readonly remoteAddress: string | null;

	// --- Lifecycle ---

	/**
	 * Whether the client went away before the response was finished. Always
	 * `false` on a platform that cannot tell.
	 */
	readonly aborted: boolean;

	/**
	 * Aborts when the client goes away before the response is finished.
	 * `undefined` on a platform that cannot tell, which `fetch` and the like
	 * take for "no signal".
	 */
	readonly abortSignal: AbortSignal | undefined;

	// --- Body ---

	/** Whether the body has been read. */
	readonly bodyUsed: boolean;

	/**
	 * The body as a stream of byte chunks. Reading it uses the body, as
	 * `bytes()` and `text()` do: they throw after it. Once one of them or
	 * `toWebRequest()` has read the body, reading the stream fails with a
	 * `TypeError`.
	 */
	readonly stream: AsyncIterable<Uint8Array>;

	/**
	 * Reads the whole body into a byte array.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * It applies while reading from the stream: a body that was already
	 * buffered is returned as it is.
	 * @throws {TypeError} If the body has already been read.
	 * @throws {RangeError} If the body is larger than `maxSize`. The request
	 * stays usable for answering: a response, such as a 413, can still be sent.
	 */
	bytes(maxSize: number): Awaitable<Uint8Array>;

	/**
	 * Reads the whole body and decodes it as UTF-8.
	 *
	 * @param maxSize The largest body to accept, in bytes. `0` means no limit.
	 * It applies while reading from the stream: a body that was already
	 * buffered is returned as it is.
	 * @throws {TypeError} If the body has already been read.
	 * @throws {RangeError} If the body is larger than `maxSize`. The request
	 * stays usable for answering: a response, such as a 413, can still be sent.
	 */
	text(maxSize: number): Awaitable<string>;

	/**
	 * Converts this request into a Fetch API `Request`. This reads the body.
	 *
	 * With a path, the URL of the `Request` is made of what this request
	 * says of itself, with that path in place of its own: `scheme`,
	 * `rawHost`, the path, `queryString`. It is for what answers under a
	 * prefix and wants its paths without it, and for what must see the path
	 * that the request was routed by: give it `path`. The path is taken as
	 * it is, so it has to be in canonical form, as `path` and a part of it
	 * are.
	 *
	 * Without one, a runtime with the Fetch API gives its own request, with
	 * the URL as the runtime made it, which is not always the one that the
	 * request was routed by (after a rewrite, and on Deno for a `Host`
	 * header that is no host).
	 *
	 * @throws {TypeError} If the body has already been read, if `rawHost` is
	 * not a valid host, or if the method is one the Fetch API refuses.
	 */
	toWebRequest(path?: string): Request;

	// --- Provided by the server ---

	/**
	 * Keeps the server alive until `promise` settles, for work that outlives
	 * the response. A rejection is passed to `reportError`.
	 *
	 * Call it while the request is being answered (in a handler or a hook,
	 * or from a body while it is sent) or while a promise that it was given
	 * before is pending. What calls it later (a timer after the response)
	 * is not kept alive on every platform: a worker of Cloudflare has
	 * stopped by then, and the event of Fastly Compute throws.
	 */
	waitUntil(promise: Promise<unknown>): void;

	/**
	 * Reports an error that was caught and survived, so that it reaches the
	 * same place as errors nothing handled.
	 */
	reportError(error: unknown): void;

	/**
	 * Aborts when the server starts to close, before it waits for the
	 * requests that are being answered. What answers for a long time
	 * (server-sent events, a long poll) ends by itself when it does.
	 * `undefined` where nothing tells: `serve()` does, and an adapter that is
	 * given a `closingSignal`.
	 */
	readonly closingSignal: AbortSignal | undefined;
}

/**
 * Request headers. The Fetch API's `Headers` satisfies this interface, which
 * leaves out everything that changes them.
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
 * What each adapter gives a request as its `adapter`, by the adapter's
 * name. The module of an adapter adds its entry, so a program has the types
 * of the adapters that it imports and of no others: nobody needs the types
 * of a platform that they do not run on.
 *
 * An entry has `name`, the same as its key. It identifies the adapter, not
 * the runtime: `"node-http"` is the adapter for the `node:http` API, which
 * also runs on Bun and Deno.
 */
export interface Adapters {}

/**
 * The adapter of a request: one of the entries of {@link Adapters}, told
 * apart by `name`. In a program that imports no adapter, a name and nothing
 * else.
 */
export type Adapter = [keyof Adapters] extends [never]
	? { readonly name: string }
	: Adapters[keyof Adapters];

/**
 * The address of a client as an adapter gives it. A client that came over
 * IPv4 to a server that takes IPv6 as well has its address from the
 * system as `::ffff:203.0.113.7`; it is given as `203.0.113.7`, which is
 * what the same client has on a server of IPv4, and what a list of
 * addresses is written with.
 */
export function clientAddress(address: string): string {
	return address.startsWith("::ffff:") && address.includes(".", 7)
		? address.slice(7)
		: address;
}

/**
 * What a runtime has of its own for a response of the Fetch API. The
 * adapter of the runtime says it, or the entry that the package's
 * conditions chose: nothing asks at run time which runtime this is.
 */
export interface OwnWays {
	/**
	 * Which runtime this is, for what has to know and is no part of the
	 * core: a request of the handler for any runtime with the Fetch API
	 * says it in its `adapter`.
	 */
	runtime?: "bun" | "deno" | "workerd";
	/**
	 * A response for a body that is a file, where the runtime has a better
	 * way to send one than as a stream of its chunks. `undefined` for a
	 * file that it has none for, which is then streamed. It throws what
	 * `new Response` throws, with nothing left open.
	 */
	file?: (source: FileSource, init: ResponseInit) => Response | undefined;
	/**
	 * Whether a stream whose body failed is ended with no error: for a
	 * runtime that prints an error that a stream ends with and gives it to
	 * nobody. Otherwise the stream ends with the error.
	 */
	endsQuietly?: boolean;
}

/**
 * What an adapter provides, internally, for the requests it creates. The
 * request's own `waitUntil()` and `reportError()` are the public way in.
 */
export interface RequestOwner {
	/** Keeps the server alive until `promise` settles. It never rejects. */
	waitUntil(promise: Promise<unknown>): void;
	/** Receives the errors reported for a request. */
	reportError(error: unknown, request: BartokRequest): void;
	/** Aborts when the server starts to close, if anything tells. */
	closingSignal?: AbortSignal;
	/**
	 * The handler that the requests are given to. It is where a request goes
	 * that is sent into the app from inside it (`dispatch()`), and a request
	 * says it under {@link HANDLER}.
	 */
	handler?: Handler<BaseContext, SerializedResponse, any>;
	/**
	 * What the runtime has of its own for a response, for a request that
	 * is sent into the app from inside it: its answer is made as the
	 * adapter makes its own. A request says it under {@link OWN_WAYS}.
	 */
	own?: OwnWays;
}

/**
 * The name under which a request of an adapter for the Fetch API says
 * what its runtime has of its own for a response. As {@link HANDLER}, it
 * is for adapters.
 */
export const OWN_WAYS: unique symbol = Symbol.for("bartok.ownWays");

/**
 * The name under which a request says the handler that it was given to, so
 * that another request can be sent into the same app from inside it
 * (`dispatch()`). The request classes of the adapters have a getter of this
 * name; one that has none cannot send such a request. It is for adapters,
 * and no part of what a program uses.
 */
export const HANDLER: unique symbol = Symbol.for("bartok.handler");

/** The context every handler starts with. */
export interface BaseContext {
	request: BartokRequest;
}
