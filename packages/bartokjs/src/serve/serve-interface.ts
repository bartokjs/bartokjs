import type { Handler } from "../composer.ts";
import type { ForwardingOptions } from "../forwarding.ts";
import type { BaseContext } from "../request.ts";
import type { SerializedResponse } from "../response.ts";

/**
 * What `serve()` takes: a handler, or what makes one without being told
 * anything, which an app is.
 */
export type Servable =
	| Handler<BaseContext, SerializedResponse, any>
	| { createHandler(): Handler<BaseContext, SerializedResponse, any> };

/**
 * The options of `serve()` that every runtime has.
 *
 * `origin` and `proxy` say where the server stands, for one that has a
 * proxy in front of it. Without `origin` it is the `ORIGIN` environment
 * variable, and without `proxy` it is `TRUST_PROXY`: a number of proxies
 * (`1`), or addresses and ranges with commas between them
 * (`10.0.0.0/8, 127.0.0.1`). One that is not what it is to be is an error,
 * which `serve()` throws. `proxy: 0` believes none, whatever the
 * environment says.
 */
export interface ServerOptions extends ForwardingOptions {
	/** A key and a certificate make the server one for HTTPS. */
	tls?: TlsOptions;
	/**
	 * An HTTP/2 server, for Node and Bun: Deno takes HTTP/2 by itself.
	 *
	 * - Node: with `tls` it also takes HTTP/1.1, and without `tls` HTTP/2
	 *   alone, from a client that begins with it.
	 * - Bun: it takes HTTP/1.1 as well, with `tls` and without. Bun says
	 *   that its HTTP/2 server is experimental.
	 */
	http2?: boolean;

	/** Where to listen. The default is the runtime's own. */
	hostname?: string;
	/**
	 * The port. Without it the `PORT` environment variable, and without that
	 * 3000. `0` asks the system for a free one: read it from `address`. A
	 * `PORT` that is no port is an error, which `serve()` throws.
	 */
	port?: number;
	/**
	 * Lets other servers listen on the same port, for a system that shares
	 * the connections among them: Linux does, and others may refuse it.
	 * Where it is refused, `ready` rejects. Deno wants the flag
	 * `--unstable-net` for it, and ends the process without.
	 */
	reusePort?: boolean;
	/**
	 * Node and Bun: with a hostname of IPv6 such as `::`, takes no
	 * connections of IPv4. Without it the system decides, and most take
	 * both. Deno takes both.
	 */
	ipv6Only?: boolean;

	/**
	 * The path of a Unix domain socket to listen on, in place of a host and
	 * a port: for a server behind a reverse proxy on the same machine.
	 * `port`, `hostname`, `reusePort` and `ipv6Only` are not taken with it,
	 * and the `PORT` of the environment is not read. Deno has no TLS on
	 * one, and does not take `tls` with it.
	 *
	 * A file that is there already and that nobody listens on (a server
	 * that ended without closing leaves one) is removed first. Where a
	 * server answers, or the file is no socket, `ready` rejects. The file
	 * is removed when the server closes.
	 *
	 * What connects has no address, so `remoteAddress` of a request is
	 * `null` unless `proxy` says where the client's address is. With
	 * `proxy`, what connects is believed, whatever the option lists: only a
	 * program on this machine that may write to the file can connect.
	 */
	unix?: string;
	/**
	 * The mode of the file of `unix`, as `chmod` takes it: `0o660` lets the
	 * file's group connect. It is set once the server listens, before
	 * `ready` resolves. Without it the file has what the process's umask
	 * leaves, with which another user cannot connect on most systems.
	 */
	unixMode?: number;
	/**
	 * Called once the server listens, in place of the line that is logged
	 * otherwise.
	 */
	onListening?(address: ServerAddress): void;
	/**
	 * Called when the server starts to close, in place of the countdown that
	 * is logged otherwise. `closingReason` and `closingTimeoutMs` of the server
	 * say why and for how long, and can change while it closes. What it
	 * throws is reported (`onUnhandledError`), and the server closes.
	 */
	onClosing?(): void;
	/**
	 * Called when the server has closed, in place of the line that is logged
	 * otherwise: the place to close what the handlers used, such as a
	 * database. A promise that it returns is waited for before the process
	 * ends after a signal (`gracefulShutdown`): until it is settled, for no
	 * longer than the connections were given (10 seconds unless
	 * `gracefulShutdown` says a number), and a signal ends the wait at once.
	 * `close()` and `closed` do not wait for it. What it throws, or what its
	 * promise is rejected with, is reported (`onUnhandledError`).
	 */
	onClosed?(): unknown;
	/** Logs nothing. The callbacks are still called. */
	silent?: boolean;

	/**
	 * Closes the server on SIGINT and SIGTERM, lets the requests that are
	 * being answered finish, and then ends the process with `process.exit(0)`.
	 *
	 * - `false`: the signals are left alone.
	 * - `true`: connections that are still open after 10 seconds are closed.
	 * - a number: that many milliseconds instead.
	 *
	 * A second signal closes them at once (one within 100 ms of the first is
	 * taken for the same press of a key).
	 *
	 * The default is `true`, in a test and in CI too: a server that is
	 * started there and is to leave the signals alone says `false`. For
	 * anything else (other signals, work before the end, no exit), listen for
	 * the signal yourself and call `close()`.
	 */
	gracefulShutdown?: boolean | number;

	/**
	 * Receives an error that left no response to send, such as a body that
	 * failed while it was sent, and the errors that are reported for a
	 * request, with the context of the request. Where nothing says which
	 * request it was, or there was none, the context is `undefined`: what
	 * `onClosing` throws, a file that Bun cannot open, a web stream that
	 * fails on Deno.
	 *
	 * It is given what goes wrong in a run as well when the handler was made
	 * without an `onUnhandledError` of its own, as that of `serve(app)` is.
	 * Without it, what belongs to a request goes to the handler's, and all is
	 * printed with `console.error` where there is neither.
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
 * A server that `serve()` started. It is returned at once, in the
 * `"starting"` state, and listens when `ready` resolves. No request reaches
 * a handler before that.
 */
export interface Server {
	/**
	 * Where the server listens: `null` until `ready` resolves. The port is the
	 * real one, also when `0` was asked for. A server that was given `unix`
	 * has the path of its socket as `unix`, an empty `hostname` and the
	 * port `0`.
	 */
	readonly address: ServerAddress | null;

	/** Whether the server was given `tls`. */
	readonly isSecure: boolean;

	/** Which of the servers this is. */
	readonly runtime: "node" | "bun" | "deno";

	/**
	 * Aborted when the server starts to close, before it waits for the
	 * requests that are being answered. A handler that answers for a long
	 * time (server-sent events, a long poll) listens to it beside the
	 * request's own signal, and ends by itself instead of being cut off when
	 * the time is up. It is aborted once: not while starting, and not when the
	 * server could not listen.
	 */
	readonly closingSignal: AbortSignal;

	/**
	 * - `"starting"`: not listening yet.
	 * - `"listening"`: takes connections.
	 * - `"closing"`: takes none, and waits for the requests in flight.
	 * - `"closed"`: over, also when the server could not listen.
	 */
	readonly state: "starting" | "listening" | "closing" | "closed";

	/**
	 * Why the server is closing: `null` before it does. `"close"` for a call
	 * of `close()`, which becomes `"signal"` when a signal arrives meanwhile.
	 */
	readonly closingReason: ClosingReason | null;

	/**
	 * How many milliseconds the requests in flight are given before their
	 * connections are closed. `0` is no limit.
	 */
	readonly closingTimeoutMs: number;

	/**
	 * Resolves when the server listens. Rejects when it cannot (the port is
	 * taken, for one): the server is then `"closed"`, and `closed` resolves.
	 *
	 * A program that has not read this by then is not left to end as if all
	 * were well: the error is printed, and `process.exitCode` is set to 1.
	 * One that has read it is told by the rejection, and nothing else is
	 * done.
	 */
	readonly ready: Promise<void>;

	/** Resolves when the server has closed. It never rejects. */
	readonly closed: Promise<void>;

	/**
	 * Stops taking connections, and waits for the requests in flight and for
	 * the promises given to `request.waitUntil()`. With `force` the open
	 * connections are closed at once and the promises are not waited for.
	 *
	 * Called while starting, it waits for `ready` first. Resolves when the
	 * server has closed.
	 */
	close(options?: { force?: boolean }): Promise<void>;

	/** For `await using server = serve(app)`: the same as `close()`. */
	[Symbol.asyncDispose](): Promise<void>;
}

/** Where a server listens. */
export interface ServerAddress {
	/** Empty for a server on a Unix domain socket. */
	hostname: string;
	/** `0` for a server on a Unix domain socket. */
	port: number;
	/**
	 * The path of the Unix domain socket, for a server that was given
	 * `unix`: such a server has no host and no port.
	 */
	unix?: string;
}

/**
 * What a `serve()` is. That of `bartokjs/serve` takes the options
 * that every runtime has, and no more. The `serve()` of one runtime
 * (`bartokjs/node`, `/bun`, `/deno`) takes a third argument, with
 * the options of that runtime alone: `ServeFn<Platform>` is such a one.
 */
export type ServeFn<Platform extends object = never> = (
	app: Servable,
	options?: ServerOptions,
	...platform: [Platform] extends [never] ? [] : [platform?: Platform]
) => Server;
