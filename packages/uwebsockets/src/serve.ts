import { lstatSync, unlinkSync } from "node:fs";
import {
	AbstractServer,
	forwardingOf,
	portOf,
	removeStaleSocket,
	unixOf,
	type Servable,
	type Server,
	type ServerOptions,
} from "bartokjs/server-base";
import uWS, {
	type AppOptions,
	type ListenOptions,
	type TemplatedApp,
	type us_listen_socket,
	type WebSocketBehavior,
} from "uWebSockets.js";
import {
	createCountingHandler,
	createUWebSocketsBehavior,
	type UWebSocketsEvents,
} from "./uws-handler.ts";
import type { InFlight } from "./uws-request.ts";

/**
 * The options of {@link serve}: those of the `serve()` of Bartok, without
 * the ones that the library has nothing for (`http2`, `ipv6Only`), and with
 * its own `tls`.
 */
export interface UWebSocketsServerOptions extends Omit<
	ServerOptions,
	"tls" | "http2" | "ipv6Only"
> {
	/**
	 * Makes it an HTTPS server: what `SSLApp()` of the library takes. The
	 * library reads the key and the certificate from files itself, so
	 * these are the names of files (`key_file_name`, `cert_file_name`,
	 * `ca_file_name`, `passphrase` and the rest), and not what is in them,
	 * as it is for the other servers.
	 */
	tls?: AppOptions;
	/**
	 * The library's limits for the WebSockets of the server, which are the
	 * same for all of them: `maxPayloadLength` (16 KiB unless told),
	 * `idleTimeout`, `maxBackpressure`, `compression` and the rest, as
	 * `ws()` of the library takes them.
	 */
	webSocket?: Omit<
		WebSocketBehavior<UWebSocketsEvents>,
		"upgrade" | "open" | "message" | "close" | "drain"
	>;
}

/** A server of {@link serve}. */
export interface UWebSocketsServer extends Server {
	/**
	 * The app of the library that serves: for what only it has, such as
	 * `publish()`, more server names, or a route of the program's own. A
	 * request that such a route answers is not one that a server that
	 * closes waits for.
	 */
	readonly app: TemplatedApp;
}

/**
 * Starts a server of uWebSockets.js for an app or a handler, as `serve()`
 * of `bartokjs/serve` does on the server of the runtime:
 *
 * ```ts
 * import { serve } from "@bartokjs/uwebsockets";
 *
 * const server = serve(app, { port: 3000 });
 * ```
 *
 * Requests for a WebSocket are taken as well.
 *
 * When it closes, it waits for the requests whose response is still to
 * come or still going out, for the open WebSockets, and for the promises
 * of `waitUntil()`, and closes every connection that is left then. The
 * library does not say which connections are between two requests, so this
 * is counted here, and it is a little less than what the server of Node
 * knows: a response of less than 64 KiB that a client has not taken yet,
 * because it reads slowly or not at all, is cut off.
 */
export function serve(
	app: Servable,
	options: UWebSocketsServerOptions = {},
): UWebSocketsServer {
	// For a program that is not checked: these would be left out with
	// nothing said.
	const others = options as ServerOptions;
	if (others.http2) {
		throw new Error(
			"uWebSockets.js does not support HTTP/2: remove the http2 option, or use serve() from bartokjs/serve",
		);
	}
	if (others.ipv6Only !== undefined) {
		throw new Error(
			"uWebSockets.js does not support ipv6Only: remove the option, and use an IPv6 or an IPv4 hostname",
		);
	}

	return new UWebSocketsServerImpl(app, options);
}

// What `listen()` of the library takes as its options: a port of its own,
// or one that other servers may listen on too, which is what it does when
// it is told nothing.
const SHARED_PORT = 0 as ListenOptions;
const EXCLUSIVE_PORT = 1 as ListenOptions;

class UWebSocketsServerImpl
	extends AbstractServer<UWebSocketsServerOptions>
	implements UWebSocketsServer
{
	override readonly runtime = "node" as const;

	readonly app: TemplatedApp;

	#listenSocket: us_listen_socket | null = null;
	// The requests that have left the library's call and are not over: the
	// handler keeps the count.
	#inFlight: InFlight = { count: 0, onNone: undefined };
	// The open WebSockets.
	#sockets = 0;
	#appClosed = false;
	// The path of the Unix domain socket, once the server listens on one:
	// the library leaves the file where it is when it closes.
	#unix: string | undefined;

	constructor(app: Servable, options: UWebSocketsServerOptions) {
		super(app, options);
		// What is wrong with these is thrown, before anything is started.
		const forwarding = forwardingOf(options);
		const unix = unixOf(options);
		// The `PORT` of the environment is not read for a socket.
		const port = unix === undefined ? portOf(options.port) : 0;
		const hostname = options.hostname;

		let native: TemplatedApp;
		if (options.tls) {
			try {
				native = uWS.SSLApp(options.tls);
			} catch (error) {
				// All that the library says is that it failed.
				throw new Error(
					"uWebSockets.js could not create an HTTPS server from the tls option, and reports no reason. Usually a file is missing, or does not contain what its option expects.",
					{ cause: error },
				);
			}
		} else {
			native = uWS.App();
		}
		this.app = native;

		const handle = createCountingHandler(
			this.handler,
			{
				...forwarding,
				unixSocket: unix !== undefined,
				scheme: options.tls ? "https" : "http",
				onUnhandledError: options.onUnhandledError,
				waitUntil: this.waitUntil,
				closingSignal: this.closingSignal,
			},
			this.#inFlight,
		);

		const behavior = createUWebSocketsBehavior(handle, options.webSocket);
		native
			.ws("/*", {
				...behavior,
				open: (ws) => {
					this.#sockets++;
					void behavior.open!(ws);
				},
				close: (ws, code, message) => {
					this.#sockets--;
					void behavior.close!(ws, code, message);
					if (this.state === "closing") this.#closeWhenIdle();
				},
			})
			.any("/*", handle);

		// The library calls back before `listen()` returns.
		const listening = (socket: us_listen_socket | false): void => {
			if (!socket) {
				// `ready` says that the server could not listen, as on the
				// runtimes: `serve()` does not throw for it.
				this.onNativeError(
					new Error(
						unix === undefined
							? `uWebSockets.js could not listen on ${hostname ?? "*"}:${port}. It reports no reason. Usually the port is in use.`
							: `uWebSockets.js could not listen on the Unix domain socket ${unix}. It reports no reason. Usually the socket's directory is missing or not writable.`,
					),
				);
				return;
			}

			this.#listenSocket = socket;
			if (unix !== undefined) this.#unix = unix;
			this.onNativeListening(
				unix === undefined
					? {
							// Without a hostname the library listens for IPv6
							// and IPv4.
							hostname: hostname ?? "::",
							port: uWS.us_socket_local_port(socket),
						}
					: { hostname: "", port: 0, unix },
			);
			this.installGracefulShutdown();
		};

		if (unix !== undefined) {
			// The library removes whatever is at the path and listens
			// there, also when it is a file, or the socket of a server
			// that runs. So what is there is looked at first, as the
			// runtimes do it: only a socket that nobody answers on is
			// removed.
			let taken = true;
			try {
				lstatSync(unix);
			} catch {
				taken = false;
			}
			if (!taken) {
				native.listen_unix(listening, unix);
				return;
			}

			void removeStaleSocket(unix).then((removed) => {
				if (removed) {
					native.listen_unix(listening, unix);
					return;
				}
				this.onNativeError(
					Object.assign(
						new Error(`listen EADDRINUSE: address already in use ${unix}`),
						{ code: "EADDRINUSE" },
					),
				);
			});
			return;
		}

		// A port that another server has is refused, as the runtimes refuse
		// it, unless it is asked for.
		const sharing = options.reusePort ? SHARED_PORT : EXCLUSIVE_PORT;
		if (hostname === undefined) native.listen(port, sharing, listening);
		else native.listen(hostname, port, sharing, listening);
	}

	protected override closeNative(force: boolean): void {
		if (this.#listenSocket) {
			uWS.us_listen_socket_close(this.#listenSocket);
			this.#listenSocket = null;
			if (this.#unix !== undefined) {
				try {
					unlinkSync(this.#unix);
				} catch {
					// Gone already.
				}
			}
		}

		if (force) {
			this.#closeApp();
			return;
		}

		// The connections that are open are still served: a request that
		// comes on one of them now is answered.
		this.#inFlight.onNone = () => this.#closeWhenIdle();
		this.#closeWhenIdle();
	}

	protected override forceCloseConnections(): void {
		this.#closeApp();
	}

	// Closes the connections once nothing is under way on any of them.
	#closeWhenIdle(): void {
		if (this.#inFlight.count > 0 || this.#sockets > 0) return;

		// Not at once: a request is no longer counted from just before its
		// response is ended, or its connection is made a WebSocket.
		setImmediate(() => {
			if (this.#inFlight.count === 0 && this.#sockets === 0) this.#closeApp();
		});
	}

	// Closes every connection, whatever is under way on it.
	#closeApp(): void {
		if (this.#appClosed) return;
		this.#appClosed = true;

		this.app.close();
		this.onNativeClose();
	}
}
