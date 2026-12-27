import type { Handler } from "../composer.ts";
import type { ForwardingOptions } from "../forwarding.ts";
import type { BaseContext } from "../request.ts";
import type { SerializedResponse } from "../response.ts";

/**
 * Values that `serve()` accepts: a handler, or an object whose
 * `createHandler()` takes no arguments, such as an app.
 */
export type Servable =
	| Handler<BaseContext, SerializedResponse, any>
	| { createHandler(): Handler<BaseContext, SerializedResponse, any> };

/**
 * Options of `serve()` that every runtime supports.
 *
 * `origin` and `proxy` configure a server behind a proxy. Without `origin`,
 * `serve()` reads the `ORIGIN` environment variable. Without `proxy`, it
 * reads `TRUST_PROXY`: a number of proxies (`1`), or a comma-separated list
 * of addresses and ranges (`10.0.0.0/8, 127.0.0.1`). `serve()` throws for
 * an invalid value. `proxy: 0` trusts no proxy, whatever the environment
 * variable says.
 */
export interface ServerOptions extends ForwardingOptions {
	/** Key and certificate for an HTTPS server. */
	tls?: TlsOptions;
	/**
	 * Starts an HTTP/2 server, on Node and Bun. Deno accepts HTTP/2 without
	 * this option.
	 *
	 * - Node: with `tls`, also accepts HTTP/1.1. Without `tls`, accepts only
	 *   HTTP/2, from clients that start with it.
	 * - Bun: also accepts HTTP/1.1, with and without `tls`. Bun's
	 *   documentation calls its HTTP/2 server experimental.
	 */
	http2?: boolean;

	/**
	 * Hostname to listen on. By default, the `HOST` environment variable, or
	 * the runtime's own default if it is not set.
	 */
	hostname?: string;
	/**
	 * Port to listen on. By default, the `PORT` environment variable, or 3000
	 * if it is not set. With `0`, the system picks a free port, which
	 * `address` reports. `serve()` throws for an invalid `PORT`.
	 */
	port?: number;
	/**
	 * Allows other servers to listen on the same port, on a system that
	 * distributes the connections among them. Linux supports it, and other
	 * systems can refuse it. If the system refuses it, `ready` rejects. Deno
	 * requires the `--unstable-net` flag for it, and ends the process without
	 * the flag.
	 */
	reusePort?: boolean;
	/**
	 * Refuses IPv4 connections on an IPv6 hostname such as `::`, on Node and
	 * Bun. Without this option, the system decides, and most systems accept
	 * both. Deno ignores it and accepts both.
	 */
	ipv6Only?: boolean;

	/**
	 * Path of a Unix domain socket to listen on, instead of a host and a
	 * port, for a server behind a reverse proxy on the same machine.
	 * `serve()` throws if `port`, `hostname`, `reusePort`, or `ipv6Only` is
	 * given with it, and does not read the `PORT` and `HOST` environment
	 * variables. Deno does not support TLS on a Unix domain socket, and
	 * `serve()` throws there if `tls` is given with `unix`.
	 *
	 * If the file exists, is a socket, and no server listens on it, `serve()`
	 * removes it first. A server that ends without closing leaves such a file
	 * behind. If a server accepts the connection, or if the file is not a
	 * socket, `ready` rejects. The file is removed when the server closes.
	 *
	 * A connection on the socket has no address, so `request.remoteAddress`
	 * is `null` unless `proxy` is given. With `proxy`, the peer that connects
	 * on the socket is trusted, whatever the option lists. Only a process on
	 * the same machine with write permission on the file can connect.
	 */
	unix?: string;
	/**
	 * Mode of the `unix` socket file, as `chmod` takes it. `0o660` lets the
	 * file's group connect. The mode is set after the server starts to
	 * listen, before `ready` resolves. Without this option, the file has the
	 * permissions that the process's umask allows, and on most systems
	 * another user cannot connect.
	 */
	unixMode?: number;
	/** Called when the server starts to listen, in place of the log line. */
	onListening?(address: ServerAddress): void;
	/**
	 * Called when the server starts to close, in place of the countdown in
	 * the log. The server's `closingReason` and `closingTimeoutMs` report why
	 * and for how long, and can change while it closes. An error that it
	 * throws is reported to `onUnhandledError`, and the server still closes.
	 */
	onClosing?(): void;
	/**
	 * Called when the server has closed, in place of the log line. Closes
	 * what the handlers used, such as a database connection.
	 *
	 * After a signal (`gracefulShutdown`), the process waits for a promise
	 * that it returns before it exits. The wait ends when the promise
	 * settles, when the time that the connections were given is up (10
	 * seconds unless `gracefulShutdown` is a number), or on another signal.
	 * `close()` and `closed` do not wait for the promise. An error that it
	 * throws, or that its promise rejects with, is reported to
	 * `onUnhandledError`.
	 */
	onClosed?(): unknown;
	/** Disables the log lines. The callbacks are still called. */
	silent?: boolean;

	/**
	 * Closes the server on SIGINT and SIGTERM, lets the requests in progress
	 * finish, and then ends the process with `process.exit(0)`.
	 *
	 * - `false`: does not handle the signals.
	 * - `true`: closes the connections that are still open after 10 seconds.
	 * - a number: the milliseconds to wait instead of 10 seconds. 0 does not
	 *   handle the signals, like `false`.
	 *
	 * A second signal closes the connections immediately. A signal within
	 * 100 ms of the first counts as the same key press.
	 *
	 * The default is `true`, including in tests and in CI. A server in a test
	 * that must leave the signals alone sets `false`. For anything else
	 * (other signals, work before the exit, no exit), listen for the signal
	 * and call `close()`.
	 */
	gracefulShutdown?: boolean | number;

	/**
	 * Receives the errors that leave no response to send, such as a response
	 * body that fails while it is sent, and the errors that are reported for
	 * a request, with the request context. The context is `undefined` when
	 * the error has no known request: an error that `onClosing` throws, a
	 * file that Bun cannot open, or a web stream that fails on Deno.
	 *
	 * Also receives the errors of the handler's run of a request when the
	 * handler was created without its own `onUnhandledError`, as the handler
	 * of `serve(app)` is. Without this option, the errors of a request go to
	 * the handler's `onUnhandledError`, and every error is printed with
	 * `console.error` when neither is given.
	 */
	onUnhandledError?: (error: unknown, ctx: BaseContext | undefined) => void;
}

export type ClosingReason = "close" | "signal";

export interface TlsOptions {
	key: string | Uint8Array | Array<string | Uint8Array>;
	cert: string | Uint8Array | Array<string | Uint8Array>;
	ca?: string | Uint8Array | Array<string | Uint8Array>;
	passphrase?: string;
}

/**
 * Server that `serve()` started. `serve()` returns it immediately, in the
 * `"starting"` state, and it is listening when `ready` resolves. No request
 * reaches a handler before that.
 */
export interface Server {
	/**
	 * Address that the server listens on, or `null` until `ready` resolves.
	 * The port is the actual port, also when `0` was requested. A server on
	 * a Unix domain socket has the socket's path as `unix`, an empty
	 * `hostname`, and `0` as the `port`.
	 */
	readonly address: ServerAddress | null;

	/** Whether the server was given `tls`. */
	readonly isSecure: boolean;

	/** Runtime of the server. */
	readonly runtime: "node" | "bun" | "deno";

	/**
	 * Signal that is aborted when the server starts to close, before it
	 * waits for the requests in progress. A handler that responds for a long
	 * time (server-sent events, a long poll) listens to it besides the
	 * request's own signal, and ends by itself instead of being cut off when
	 * the time is up. The signal is aborted once, and not while the server
	 * starts or when it could not listen.
	 */
	readonly closingSignal: AbortSignal;

	/**
	 * - `"starting"`: not listening yet.
	 * - `"listening"`: accepts connections.
	 * - `"closing"`: accepts no connections, and waits for the requests in
	 *   progress.
	 * - `"closed"`: closed, also when the server could not listen.
	 */
	readonly state: "starting" | "listening" | "closing" | "closed";

	/**
	 * Reason that the server is closing, or `null` before it closes.
	 * `"close"` for a call to `close()`, which becomes `"signal"` when a
	 * signal arrives while the server closes.
	 */
	readonly closingReason: ClosingReason | null;

	/**
	 * Milliseconds that the requests in progress are given before their
	 * connections are closed. `0` means no limit.
	 */
	readonly closingTimeoutMs: number;

	/**
	 * Resolves when the server is listening. Rejects when it cannot listen,
	 * for example because the port is in use. The server is then
	 * `"closed"`, and `closed` resolves.
	 *
	 * If the program has not read `ready` by then, the error is printed and
	 * `process.exitCode` is set to 1, so that the program does not end as if
	 * it had succeeded. A program that has read `ready` only gets the
	 * rejection.
	 */
	readonly ready: Promise<void>;

	/** Resolves when the server has closed. Never rejects. */
	readonly closed: Promise<void>;

	/**
	 * Stops accepting connections, and waits for the requests in progress
	 * and for the promises given to `request.waitUntil()`. With `force`, the
	 * open connections are closed immediately, and the promises are not
	 * waited for.
	 *
	 * Called while the server starts, waits for `ready` first. Resolves when
	 * the server has closed.
	 */
	close(options?: { force?: boolean }): Promise<void>;

	/** The same as `close()`, for `await using server = serve(app)`. */
	[Symbol.asyncDispose](): Promise<void>;
}

/** Address that a server listens on. */
export interface ServerAddress {
	/** Empty for a server on a Unix domain socket. */
	hostname: string;
	/** `0` for a server on a Unix domain socket. */
	port: number;
	/**
	 * Path of the Unix domain socket, for a server that was given `unix`.
	 * Such a server has no host and no port.
	 */
	unix?: string;
}

/**
 * Type of a `serve()` function. The `serve()` of `bartokjs/serve` takes
 * only the options that every runtime supports. The `serve()` of a single
 * runtime (`bartokjs/node`, `/bun`, `/deno`) takes a third argument with
 * that runtime's own options, and its type is `ServeFn<Platform>`.
 */
export type ServeFn<Platform extends object = never> = (
	app: Servable,
	options?: ServerOptions,
	...platform: [Platform] extends [never] ? [] : [platform?: Platform]
) => Server;
