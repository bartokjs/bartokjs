import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import process from "node:process";
import { printError, type Handler } from "../composer.ts";
import { createForwarding, type ForwardingOptions } from "../forwarding.ts";
import type { BaseContext } from "../request.ts";
import type { SerializedResponse } from "../response.ts";
import type {
	ClosingReason,
	Servable,
	Server,
	ServerAddress,
	ServerOptions,
} from "./serve-interface.ts";

// The servers of this process that listen for the signals and have not
// closed, and whether a signal has come. A signal closes each of them, and
// the process is ended when the last has closed: ended by the first, the
// others would be cut off in the middle of their requests.
const awaited = new Set<object>();
let exiting = false;

/**
 * Options that every server supports, with any type for `tls`. The base
 * only checks whether `tls` is given. A server that cannot accept the keys
 * and certificates themselves, such as one on uWebSockets.js, has its own
 * type there.
 */
export type AbstractServerOptions = Omit<ServerOptions, "tls"> & {
	tls?: object;
};

/**
 * Base class of the runtimes' servers: the states, the order of closing,
 * the log lines, and the signal handling.
 *
 * Uses `node:process`, which Bun and Deno also have.
 *
 * A runtime's server starts the runtime's own server, calls
 * `onNativeListening`, `onNativeError`, and `onNativeClose` when that
 * server reports those events, and implements how to close it.
 *
 * Exported as `bartokjs/server-base`, for a `serve()` on another server.
 */
export abstract class AbstractServer<
	Options extends AbstractServerOptions = ServerOptions,
> implements Server {
	abstract readonly runtime: "node" | "bun" | "deno";

	readonly isSecure: boolean;

	address: ServerAddress | null = null;
	state: "starting" | "listening" | "closing" | "closed" = "starting";
	closingReason: ClosingReason | null = null;
	closingTimeoutMs = 0;

	readonly closed: Promise<void>;
	readonly closingSignal: AbortSignal;

	protected readonly handler: Handler<BaseContext, SerializedResponse, any>;
	protected readonly options: Options;

	#ready: Promise<void>;
	#readyRead = false;
	#resolveReady!: () => void;
	#rejectReady!: (reason: unknown) => void;
	#resolveClosed!: () => void;

	#closingController = new AbortController();

	#shutdownStartedAt: number | null = null;
	#forceTimer: ReturnType<typeof setTimeout> | null = null;
	#lastPrintedStatus = "";
	// Whether the default line for closing is said once, and not each second.
	#saysOnce = false;
	// Whether the signal that closes the server is SIGINT.
	#byKey = false;
	// What `onClosed` returned, when that is a promise: the end of the
	// process after a signal waits for it.
	#afterClosed: Promise<void> | undefined;

	// Whether the file of a Unix domain socket was looked at already, when
	// the server could not listen there: once.
	#lookedAtSocket = false;

	#pendingPromises = new Set<Promise<unknown>>();
	#forced = false;
	#waitUntilAbort: (() => void) | null = null;

	/**
	 * `secure` is for a server whose keys are in its platform's options
	 * instead of in `tls`.
	 */
	constructor(app: Servable, options: Options, secure = !!options.tls) {
		this.handler = typeof app === "function" ? app : app.createHandler();
		this.options = options;
		this.isSecure = secure;
		this.#ready = new Promise<void>((resolve, reject) => {
			this.#resolveReady = resolve;
			this.#rejectReady = reject;
		});
		// Who does not wait for `ready` is told by `closed`, and should not
		// get an unhandled rejection besides. See `onNativeError` for what
		// such a program gets in its place.
		this.#ready.catch(() => {});
		this.closed = new Promise<void>((resolve) => {
			this.#resolveClosed = resolve;
		});
		this.closingSignal = this.#closingController.signal;
		// The adapters are given this as it is.
		this.waitUntil = this.waitUntil.bind(this);
	}

	// --- For everyone ---

	// That it was read is noted: who reads it is told when the server
	// cannot listen, and who does not has to be told in another way.
	get ready(): Promise<void> {
		this.#readyRead = true;
		return this.#ready;
	}

	async close(options?: { force?: boolean }): Promise<void> {
		return this.#shutdown({
			reason: "close",
			force: options?.force ?? false,
			gracefulTimeoutMs: 0,
		});
	}

	async [Symbol.asyncDispose](): Promise<void> {
		await this.close();
	}

	/**
	 * Receives the promises of `request.waitUntil()`, and is passed to the
	 * adapter. A closing server waits for them before it is `"closed"`,
	 * unless it is forced. The request ensures that the promises never
	 * reject.
	 */
	waitUntil(promise: Promise<unknown>): void {
		this.#pendingPromises.add(promise);
		void promise.then(() => {
			this.#pendingPromises.delete(promise);
		});
	}

	// --- What the server of a runtime calls ---

	/** Called when the runtime's server is listening. */
	protected onNativeListening(address: ServerAddress): void {
		this.address = address;
		this.state = "listening";

		const mode = this.options.unixMode;
		if (address.unix !== undefined && mode !== undefined) {
			try {
				chmodSync(address.unix, mode);
			} catch (error) {
				// It listens where those that were to connect may not be
				// able to: it is closed, and `ready` says why.
				this.#rejectReady(error);
				this.#tellUnlessRead(error);
				void this.close({ force: true });
				return;
			}
		}

		this.#resolveReady();
		this.#dispatchListening(address);
	}

	/** Called when the runtime's server could not listen. */
	protected onNativeError(error: unknown): void {
		if (this.state !== "starting") return;
		this.state = "closed";
		this.#rejectReady(error);
		this.#resolveClosed();
		this.#tellUnlessRead(error);
	}

	/**
	 * Called when the runtime's server could not listen, with `again` to try
	 * once more. On a Unix domain socket whose file exists, a socket file
	 * that no server accepts connections on was left behind by a server that
	 * ended without closing. That file is removed, and `again` is called,
	 * once. Every other error is handled as by `onNativeError`.
	 */
	protected onNativeListenError(error: unknown, again: () => void): void {
		const path = this.options.unix;
		if (
			path === undefined ||
			this.#lookedAtSocket ||
			this.state !== "starting" ||
			!isAddressInUse(error)
		) {
			this.onNativeError(error);
			return;
		}

		this.#lookedAtSocket = true;
		void removeStaleSocket(path).then((removed) => {
			if (removed) again();
			else this.onNativeError(error);
		});
	}

	// A program that never looked at `ready` would end as if all were
	// well, with nothing said: `serve(app)` and no more is such a
	// program. It is told here, and the process ends with a code that
	// says so. The program gets a turn to look first: Bun and Deno say
	// that they cannot listen while `serve()` still runs.
	#tellUnlessRead(error: unknown): void {
		setTimeout(() => {
			if (this.#readyRead) return;
			console.error(error);
			process.exitCode = 1;
		}, 0);
	}

	/** Called when the runtime's server has closed. */
	protected onNativeClose(): void {
		if (this.state === "closed") return;

		// The promises of `waitUntil` get their chance before the server is
		// closed, unless it is forced.
		if (this.state === "closing" && !this.#forced) {
			void this.#drainAndFinalize();
		} else {
			this.#finalizeClose();
		}
	}

	async #drainAndFinalize(): Promise<void> {
		// Lets `#triggerForce` end the wait.
		const aborted = new Promise<void>((resolve) => {
			this.#waitUntilAbort = resolve;
		});

		while (this.#pendingPromises.size > 0 && !this.#forced) {
			await Promise.race([
				Promise.allSettled([...this.#pendingPromises]),
				aborted,
			]);
		}
		this.#finalizeClose();
	}

	#finalizeClose(): void {
		const wasShuttingDown = this.state === "closing";
		if (this.#forceTimer) {
			clearTimeout(this.#forceTimer);
			this.#forceTimer = null;
		}
		this.state = "closed";
		this.#resolveClosed();
		if (wasShuttingDown) this.#dispatchClosed();
	}

	// --- What the server of a runtime says ---

	/**
	 * Stops the runtime's server from accepting connections. With `force`,
	 * also closes the open connections, and `forceCloseConnections` is not
	 * called afterwards.
	 */
	protected abstract closeNative(force: boolean): void;

	/**
	 * Closes the connections that are still open after a `closeNative`
	 * without force: on a second `close()`, on a second signal, or when the
	 * time is up.
	 */
	protected abstract forceCloseConnections(): void;

	// --- Closing ---

	async #shutdown(opts: {
		reason: ClosingReason;
		force: boolean;
		gracefulTimeoutMs: number;
	}): Promise<void> {
		if (this.state === "starting") {
			try {
				await this.#ready;
			} catch {
				return this.closed;
			}
		}
		if (this.state !== "listening") {
			// A second call can still ask for force.
			if (opts.force && this.state === "closing") this.#triggerForce();
			return this.closed;
		}

		this.state = "closing";
		this.closingReason = opts.reason;
		this.closingTimeoutMs = opts.gracefulTimeoutMs;
		this.#shutdownStartedAt = Date.now();

		this.#closingController.abort();
		this.#dispatchClosing();
		this.#scheduleForceTimer();

		if (opts.force) this.#forced = true;
		this.closeNative(opts.force);
		return this.closed;
	}

	#triggerForce(): void {
		if (this.#forced) return;
		this.#forced = true;
		// Ends the wait of `#drainAndFinalize` for the `waitUntil` promises.
		this.#waitUntilAbort?.();
		this.forceCloseConnections();
	}

	#upgradeShutdownToSignal(timeoutMs: number): void {
		if (this.state !== "closing" || this.closingReason !== "close") return;
		this.closingReason = "signal";
		this.closingTimeoutMs = timeoutMs;
		this.#shutdownStartedAt = Date.now();
		this.#scheduleForceTimer();
		if (this.#saysOnce) this.#printShutdownStatus();
	}

	#scheduleForceTimer(): void {
		if (this.#forceTimer) clearTimeout(this.#forceTimer);
		this.#forceTimer = null;
		if (this.closingTimeoutMs > 0) {
			this.#forceTimer = setTimeout(() => {
				this.#triggerForce();
			}, this.closingTimeoutMs);
		}
	}

	// --- The callbacks, or the lines that are logged without them ---

	#dispatchListening(address: ServerAddress): void {
		if (this.options.onListening) {
			this.options.onListening(address);
		} else if (!this.options.silent) {
			if (address.unix !== undefined) {
				log(`Listening on unix:${address.unix}`);
				return;
			}

			const protocol = this.isSecure ? "https" : "http";
			const host = displayHostname(address.hostname);
			log(`Listening on ${protocol}://${host}:${address.port}`);
		}
	}

	#dispatchClosing(): void {
		if (this.options.onClosing) {
			// Whatever it does, the server closes. Left to throw, it would
			// leave the server in a state that says that it takes no
			// requests, taking them, and with no `close()` that ends it.
			try {
				this.options.onClosing();
			} catch (error) {
				try {
					(this.options.onUnhandledError ?? printError)(error, undefined);
				} catch {
					// Nothing sensible is left to do with an error from the
					// reporter.
				}
			}
		} else if (!this.options.silent) {
			this.#defaultClosingLogger();
		}
	}

	#dispatchClosed(): void {
		if (this.options.onClosed) {
			// As with `onClosing`: what it throws is reported, here and when
			// what it returned is rejected, so that the wait for it ends by
			// one way alone.
			const report = (error: unknown) => {
				try {
					(this.options.onUnhandledError ?? printError)(error, undefined);
				} catch {
					// Nothing sensible is left to do with an error from the
					// reporter.
				}
			};

			let returned: unknown;
			try {
				returned = this.options.onClosed();
			} catch (error) {
				report(error);
				return;
			}

			if (
				typeof (returned as PromiseLike<unknown> | null)?.then === "function"
			) {
				this.#afterClosed = Promise.resolve(returned).then(undefined, report);
			}
		} else if (!this.options.silent) {
			log("Server closed.");
		}
	}

	#defaultClosingLogger(): void {
		// Reads `closingReason` and `closingTimeoutMs` each time, so the line
		// follows when a signal takes over a `close()`.
		this.#printShutdownStatus();
		// The seconds as they pass are for a terminal. Anything else (a file,
		// the logs of a container) has the line once, and once more when a
		// signal takes over a `close()`.
		if (!process.stdout.isTTY) {
			this.#saysOnce = true;
			return;
		}
		const interval = setInterval(() => this.#printShutdownStatus(), 1000);
		void this.closed.finally(() => clearInterval(interval));
	}

	#printShutdownStatus(): void {
		let msg: string;
		if (this.closingTimeoutMs <= 0 || this.#shutdownStartedAt === null) {
			msg = "Shutting down...";
		} else {
			const elapsed = Date.now() - this.#shutdownStartedAt;
			const remainingMs = Math.max(0, this.closingTimeoutMs - elapsed);
			const remainingSec = Math.ceil(remainingMs / 1000);
			if (remainingSec === 0) return;
			// Of the two signals it is the one that a key sends.
			const suffix =
				this.closingReason === "signal" && this.#byKey
					? " Press Ctrl+C again to force."
					: "";
			msg = `Shutting down in ${remainingSec} seconds...${suffix}`;
		}
		if (msg !== this.#lastPrintedStatus) {
			log(msg);
			this.#lastPrintedStatus = msg;
		}
	}

	// --- The signals ---

	/**
	 * Listens for SIGINT and SIGTERM when `gracefulShutdown` enables it. A
	 * runtime's server calls this before the runtime's own server listens,
	 * so that no signal arrives between the two.
	 */
	protected installGracefulShutdown(): void {
		const cfg = this.options.gracefulShutdown ?? true;
		if (!cfg) return;

		const timeoutMs = typeof cfg === "number" ? cfg : 10_000;

		// A second signal this soon after the first is taken for the same
		// press of a key. A later one means "now".
		const DOUBLE_PRESS_GRACE_MS = 100;
		let firstSignalAt = 0;

		const exitOnClosed = () => {
			exiting = true;
		};

		const onSignal = (signal: string) => {
			if (this.state === "starting" || this.state === "listening") {
				firstSignalAt = Date.now();
				this.#byKey = signal === "SIGINT";
				exitOnClosed();
				void this.#shutdown({
					reason: "signal",
					force: false,
					gracefulTimeoutMs: timeoutMs,
				});
			} else if (this.state === "closed") {
				// What is left is the wait for `onClosed`, which a signal ends:
				// the second one, or the first after a `close()`.
				if (Date.now() - firstSignalAt < DOUBLE_PRESS_GRACE_MS) return;
				exitOnClosed();
				endWait?.();
			} else if (this.state === "closing") {
				if (this.closingReason === "close") {
					// A `close()` was under way: the signal takes it over,
					// with its own time limit.
					firstSignalAt = Date.now();
					this.#byKey = signal === "SIGINT";
					exitOnClosed();
					this.#upgradeShutdownToSignal(timeoutMs);
				} else {
					if (Date.now() - firstSignalAt < DOUBLE_PRESS_GRACE_MS) return;
					this.#triggerForce();
				}
			}
		};

		process.on("SIGINT", onSignal);
		process.on("SIGTERM", onSignal);
		awaited.add(this);

		let endWait: (() => void) | undefined;

		void this.closed.finally(() => {
			const end = () => {
				process.off("SIGINT", onSignal);
				process.off("SIGTERM", onSignal);
				awaited.delete(this);
				if (exiting && awaited.size === 0) process.exit(0);
			};

			// `onClosed` was called before this runs, when it is called at all.
			const after = this.#afterClosed;
			if (after === undefined) return end();

			// What `onClosed` returned is waited for: until it is settled, for
			// as long again as the connections were given, or until a signal.
			const timer = setTimeout(() => endWait!(), timeoutMs);
			endWait = () => {
				endWait = undefined;
				clearTimeout(timer);
				end();
			};
			void after.then(() => endWait?.());
		});
	}
}

/**
 * Returns the requested port, or the `PORT` environment variable, or 3000.
 *
 * @throws {RangeError} For an invalid `PORT`. Otherwise, the server would
 *   listen on 3000, where nobody expects it, without an error.
 */
export function portOf(port: number | undefined): number {
	if (port !== undefined) return port;

	const env = readEnv("PORT")?.trim();
	if (!env) return 3000;

	// Digits alone: `Number` would take `0x50` and `1e3` too.
	const n = /^\d+$/.test(env) ? Number(env) : NaN;
	if (!(n <= 65535)) {
		throw new RangeError(
			`The environment variable PORT is ${JSON.stringify(env)}, which is not a valid port: it must be a whole number from 0 to 65535`,
		);
	}
	return n;
}

/**
 * Returns the requested hostname, or the `HOST` environment variable, or
 * `undefined` for the runtime's default.
 */
export function hostnameOf(hostname: string | undefined): string | undefined {
	return hostname ?? (readEnv("HOST")?.trim() || undefined);
}

/**
 * Returns the requested `origin` and `proxy`. For each one that is not
 * given, reads the `ORIGIN` or the `TRUST_PROXY` environment variable: a
 * number of proxies, or a comma-separated list of addresses and ranges.
 *
 * @throws {TypeError} For an invalid value of either, in the options or in
 *   the environment. Otherwise, a server that trusts no proxy would
 *   respond with the wrong addresses, without an error.
 */
export function forwardingOf(options: ForwardingOptions): ForwardingOptions {
	let origin = options.origin;
	if (origin === undefined) {
		origin = readEnv("ORIGIN")?.trim() || undefined;
		if (origin !== undefined) checkEnv("ORIGIN", { origin });
	}

	let proxy = options.proxy;
	if (proxy === undefined) {
		const env = readEnv("TRUST_PROXY")?.trim();
		if (env) {
			// Digits alone, as with `PORT`.
			proxy = /^\d+$/.test(env)
				? Number(env)
				: env.split(",").map((entry) => entry.trim());
			checkEnv("TRUST_PROXY", { proxy });
		}
	}

	// What the options said is checked here as well, and not left to the
	// adapter: this is called where what is thrown reaches the caller.
	createForwarding({ origin, proxy });

	return { origin, proxy };
}

/**
 * Returns the path of the Unix domain socket that the options request, or
 * `undefined` for a server on a host and a port.
 *
 * @throws {TypeError} For an invalid path, for `unixMode` without `unix`,
 *   and for the options of a host and a port (`port`, `hostname`,
 *   `reusePort`, `ipv6Only`) with `unix`.
 */
export function unixOf(options: AbstractServerOptions): string | undefined {
	const unix = options.unix;
	if (unix === undefined) {
		if (options.unixMode !== undefined) {
			throw new TypeError(
				"serve(): unixMode requires unix: it is the mode of the socket's file",
			);
		}
		return undefined;
	}

	if (typeof unix !== "string" || unix === "") {
		throw new TypeError(
			"serve(): unix must be the path of a Unix domain socket, such as /run/app.sock",
		);
	}
	for (const name of ["port", "hostname", "reusePort", "ipv6Only"] as const) {
		if (options[name] !== undefined) {
			throw new TypeError(
				`serve(): ${name} cannot be given with unix: a Unix domain socket has a path, and no host or port`,
			);
		}
	}
	return unix;
}

/**
 * Removes a Unix domain socket file that no server listens on, and returns
 * whether it did. Leaves a file that is not a socket, a socket that a
 * server accepts the connection on, and a socket that cannot be checked.
 */
export async function removeStaleSocket(path: string): Promise<boolean> {
	try {
		if (!lstatSync(path).isSocket()) return false;
	} catch {
		return false;
	}

	// Loaded when it is needed, which is after a server that did not close.
	const { connect } = await import("node:net");
	const refused = await new Promise<boolean>((resolve) => {
		const socket = connect(path);
		socket.once("connect", () => {
			socket.destroy();
			resolve(false);
		});
		socket.once("error", (error: { code?: string }) =>
			resolve(error.code === "ECONNREFUSED"),
		);
	});
	if (!refused) return false;

	try {
		unlinkSync(path);
	} catch {
		return false;
	}
	return true;
}

// As Node and Bun say it, and as Deno does.
function isAddressInUse(error: unknown): boolean {
	return (
		(error as { code?: unknown } | null)?.code === "EADDRINUSE" ||
		(error as { name?: unknown } | null)?.name === "AddrInUse"
	);
}

/**
 * Throws for a platform option (in the third argument of the platform's
 * `serve()`) that `serve()` sets itself. `owned` maps each such option to
 * where it belongs, or to why it cannot be given. The types alone cannot
 * prevent it: the platform options accept anything when the platform's
 * types are not installed.
 */
export function refuseOwned(
	platform: object,
	name: string,
	owned: Readonly<Record<string, string>>,
): void {
	for (const key in owned) {
		if ((platform as Record<string, unknown>)[key] !== undefined) {
			throw new TypeError(
				`serve(): ${key} cannot be set in ${name}'s options: ${owned[key]}`,
			);
		}
	}
}

/** Message of `refuseOwned` for an option that every `serve()` has. */
export const IN_SECOND =
	"it is an option of serve() itself, in the second argument";

function checkEnv(name: string, options: ForwardingOptions): void {
	try {
		createForwarding(options);
	} catch (error) {
		throw new TypeError(
			`The environment variable ${name}: ${(error as Error).message}`,
			{ cause: error },
		);
	}
}

// Deno refuses to read the environment without the permission for it. A
// variable that cannot be read is one that is not set.
function readEnv(name: string): string | undefined {
	try {
		return process.env[name];
	} catch {
		return undefined;
	}
}

function displayHostname(host: string): string {
	if (!host || host === "0.0.0.0" || host === "::") return "localhost";
	if (host.includes(":")) return `[${host}]`;
	return host;
}

function log(message: string): void {
	// oxlint-disable-next-line no-console
	console.log(message);
}
