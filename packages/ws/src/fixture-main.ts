// What the fixtures of the package run, each with the `serve` of its
// runtime: checks of WebSockets behind a real server, with the client of
// the same runtime. The tests start a fixture and read what it prints.
import assert from "node:assert/strict";
import { connect, type Socket } from "node:net";
import {
	bartok,
	text,
	type Awaitable,
	type BartokRequest,
} from "@bartokjs/bartok";
import {
	originOf,
	QUIET,
	runChecks,
	sleep,
	within,
	type Check,
	type Runtime,
} from "../../bartok/src/serve/fixture-main.ts";
import type { ServeFn } from "../../bartok/src/serve/serve-interface.ts";
import { webSocket, WebSocketHub, type WebSocketData } from "./index.ts";

// The client of the runtime, with what it got in the order that it came.
class Client {
	readonly socket: WebSocket;
	readonly closed: Promise<{ code: number; reason: string }>;
	#got: WebSocketData[] = [];
	#wake: (() => void) | undefined;
	#over = false;

	static async connect(url: string, protocols?: string[]): Promise<Client> {
		const client = new Client(url, protocols);
		await within(client.#opened, 2000, "the connection");
		return client;
	}

	#opened: Promise<void>;

	constructor(url: string, protocols?: string[]) {
		const socket = new WebSocket(url.replace(/^http/, "ws"), protocols);
		socket.binaryType = "arraybuffer";
		this.socket = socket;

		this.#opened = new Promise((resolve, reject) => {
			socket.addEventListener("open", () => resolve());
			socket.addEventListener("error", () =>
				reject(new Error("The client could not connect")),
			);
		});
		// For a client that is expected not to connect.
		this.#opened.catch(() => {});

		socket.addEventListener("message", (event) => {
			const data = event.data as string | ArrayBuffer;
			this.#got.push(typeof data === "string" ? data : new Uint8Array(data));
			this.#wake?.();
		});
		this.closed = new Promise((resolve) => {
			socket.addEventListener("close", (event) => {
				this.#over = true;
				this.#wake?.();
				resolve({ code: event.code, reason: event.reason });
			});
		});
	}

	/** The next message, or `null` when the connection is over. */
	async next(): Promise<WebSocketData | null> {
		return within(
			(async () => {
				for (;;) {
					if (this.#got.length !== 0) return this.#got.shift()!;
					if (this.#over) return null;
					await new Promise<void>((resolve) => (this.#wake = resolve));
				}
			})(),
			2000,
			"a message",
		);
	}

	send(data: WebSocketData): void {
		this.socket.send(data);
	}

	close(code?: number, reason?: string): Promise<{ code: number }> {
		this.socket.close(code, reason);
		return within(this.closed, 2000, "the close");
	}
}

// A handshake by hand, for what the client of a runtime does not let a
// program say or see: the headers both ways. It gives the head of the
// answer, and the connection as it is then.
function handshake(
	origin: string,
	path: string,
	headers = "",
	upgrade = "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n",
): Promise<{ head: string; status: number; socket: Socket; rest: Buffer[] }> {
	const { hostname, port, host } = new URL(origin);
	return within(
		new Promise((resolve, reject) => {
			const socket = connect(Number(port), hostname, () => {
				socket.write(
					`GET ${path} HTTP/1.1\r\nHost: ${host}\r\n${upgrade}${headers}\r\n`,
				);
			});
			let got = Buffer.alloc(0);
			const rest: Buffer[] = [];
			let done = false;
			socket.on("data", (chunk: Buffer) => {
				if (done) {
					rest.push(chunk);
					return;
				}

				got = Buffer.concat([got, chunk]);
				const end = got.indexOf("\r\n\r\n");
				if (end === -1) return;

				done = true;
				const head = got.subarray(0, end).toString("latin1");
				if (got.length > end + 4) rest.push(got.subarray(end + 4));
				resolve({
					head,
					status: Number(head.split(" ")[1]),
					socket,
					rest,
				});
			});
			socket.on("error", reject);
		}),
		2000,
		"the answer to the handshake",
	);
}

async function until(what: string, condition: () => boolean): Promise<void> {
	const deadline = Date.now() + 2000;
	while (!condition()) {
		if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
		await sleep(5);
	}
}

const encode = (value: string) => new TextEncoder().encode(value);

export const checks: Record<string, Check> = {
	"a text and bytes go both ways, each as what it is": async (serve) => {
		const got: WebSocketData[] = [];
		const app = bartok().get("/echo", ({ request }) =>
			webSocket(request, {
				onOpen: (peer) => peer.send("welcome"),
				onMessage(peer, data) {
					got.push(data);
					peer.send(data);
				},
			}),
		);
		const server = serve(app, QUIET);
		await server.ready;

		const client = await Client.connect(`${originOf(server)}/echo`);
		assert.equal(await client.next(), "welcome");

		client.send("a text, with ünicode");
		assert.equal(await client.next(), "a text, with ünicode");

		client.send(new Uint8Array([0, 1, 2, 255]));
		assert.deepEqual(await client.next(), new Uint8Array([0, 1, 2, 255]));

		assert.equal(got[0], "a text, with ünicode");
		assert.ok(got[1] instanceof Uint8Array);
		assert.deepEqual([...got[1]], [0, 1, 2, 255]);

		await client.close();
		await within(server.close({ force: true }), 2000, "close()");
	},

	"a hub has its peers, their data from upgrade, and broadcasts": async (
		serve,
	) => {
		const closed: [string, number, string][] = [];
		const hub = new WebSocketHub<
			{ name: string },
			{ request: BartokRequest; name: string | null }
		>({
			upgrade: (ctx) =>
				ctx.name ? { name: ctx.name } : text("Who?", { status: 401 }),
			open: (peer) => peer.send(`hello ${peer.data.name}`),
			message(peer, data) {
				hub.broadcast(
					`${peer.data.name}: ${data as string}`,
					(other) => other !== peer,
				);
			},
			close: (peer, code, reason) =>
				closed.push([peer.data.name, code, reason]),
		});
		const app = bartok()
			.derive("name", (ctx) => ctx.request.toURL()!.searchParams.get("name"))
			.get("/chat", hub.handler);
		const server = serve(app, QUIET);
		await server.ready;
		const origin = originOf(server);

		const ada = await Client.connect(`${origin}/chat?name=ada`);
		const bob = await Client.connect(`${origin}/chat?name=bob`);
		assert.equal(await ada.next(), "hello ada");
		assert.equal(await bob.next(), "hello bob");
		assert.equal(hub.peers.size, 2);

		ada.send("hi");
		assert.equal(await bob.next(), "ada: hi");
		// A text for many is made into bytes once where the platform can
		// send those: it is still a text for each, and the same one.
		hub.broadcast("to all, with ünicode");
		assert.equal(await ada.next(), "to all, with ünicode");
		assert.equal(await bob.next(), "to all, with ünicode");

		// What `upgrade` answers is the answer, and no peer is made.
		const refused = await handshake(origin, "/chat");
		assert.equal(refused.status, 401);
		refused.socket.destroy();
		assert.equal(hub.peers.size, 2);

		await ada.close(4000, "bye");
		await until("ada's peer is closed", () => hub.peers.size === 1);
		assert.deepEqual(closed, [["ada", 4000, "bye"]]);

		hub.broadcast("still here");
		assert.equal(await bob.next(), "still here");

		await bob.close();
		await until("bob's peer is closed", () => hub.peers.size === 0);
		await within(server.close({ force: true }), 2000, "close()");
	},

	"the answer to the handshake has the headers of the response, after every hook":
		async (serve) => {
			const app = bartok()
				.afterSerialization((response) => {
					response.headers.set("x-hook", "ran");
					response.headers.append("set-cookie", "seen=1");
				})
				.get("/socket", ({ request }) =>
					webSocket(request, { headers: { "x-hub": "here" } }),
				);
			const server = serve(app, QUIET);
			await server.ready;

			const { head, status, socket } = await handshake(
				originOf(server),
				"/socket",
			);
			assert.equal(status, 101);
			assert.match(head, /\r\nupgrade: websocket(\r\n|$)/i);
			assert.match(
				head,
				/\r\nsec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=(\r\n|$)/i,
			);
			assert.match(head, /\r\nx-hub: here(\r\n|$)/i);
			assert.match(head, /\r\nx-hook: ran(\r\n|$)/i);
			assert.match(head, /\r\nset-cookie: seen=1(\r\n|$)/i);

			socket.destroy();
			await within(server.close({ force: true }), 2000, "close()");
		},

	"a request that asks for no WebSocket is answered with a 426": async (
		serve,
	) => {
		let opened = 0;
		const app = bartok().get("/socket", ({ request }) =>
			webSocket(request, { onOpen: () => void opened++ }),
		);
		const server = serve(app, QUIET);
		await server.ready;

		const response = await fetch(`${originOf(server)}/socket`);
		assert.equal(response.status, 426);
		assert.equal(response.headers.get("upgrade"), "websocket");
		await response.body?.cancel();
		assert.equal(opened, 0);

		await within(server.close({ force: true }), 2000, "close()");
	},

	"a page of another origin is refused, unless the hub names it": async (
		serve,
	) => {
		const app = bartok()
			.get("/own", ({ request }) => webSocket(request))
			.get("/listed", ({ request }) =>
				webSocket(request, { origins: ["https://app.example.com"] }),
			)
			.get("/asked", ({ request }) =>
				webSocket(request, {
					origins: (origin) => Promise.resolve(origin.endsWith(".example.org")),
				}),
			);
		const server = serve(app, QUIET);
		await server.ready;
		const origin = originOf(server);

		const statusOf = async (path: string, from?: string) => {
			const answer = await handshake(
				origin,
				path,
				from === undefined ? "" : `Origin: ${from}\r\n`,
			);
			answer.socket.destroy();
			return answer.status;
		};

		// Not a browser.
		assert.equal(await statusOf("/own"), 101);
		// The site's own page.
		assert.equal(await statusOf("/own", origin), 101);
		assert.equal(await statusOf("/own", "https://evil.example"), 403);
		assert.equal(await statusOf("/own", "null"), 403);

		assert.equal(await statusOf("/listed", "https://app.example.com"), 101);
		assert.equal(await statusOf("/listed", "https://evil.example"), 403);

		assert.equal(await statusOf("/asked", "https://a.example.org"), 101);
		assert.equal(await statusOf("/asked", "https://evil.example"), 403);

		await within(server.close({ force: true }), 2000, "close()");
	},

	"a subprotocol is the first that the client offers and the hub speaks":
		async (serve) => {
			const protocols: string[] = [];
			const app = bartok().get("/socket", ({ request }) =>
				webSocket(request, {
					protocols: ["v2", "v1"],
					onOpen: (peer) => void protocols.push(peer.protocol),
				}),
			);
			const server = serve(app, QUIET);
			await server.ready;
			const origin = originOf(server);

			const first = await Client.connect(`${origin}/socket`, ["v1", "v2"]);
			assert.equal(first.socket.protocol, "v1");
			await first.close();

			const none = await Client.connect(`${origin}/socket`);
			assert.equal(none.socket.protocol, "");
			await none.close();

			// None of what is offered is spoken: the answer names none.
			const other = await handshake(
				origin,
				"/socket",
				"Sec-WebSocket-Protocol: v9\r\n",
			);
			assert.equal(other.status, 101);
			assert.doesNotMatch(other.head, /sec-websocket-protocol/i);
			other.socket.destroy();

			await until("all three opened", () => protocols.length === 3);
			assert.deepEqual(protocols, ["v1", "", ""]);

			await within(server.close({ force: true }), 2000, "close()");
		},

	"peer.close() tells the client the code and the reason, and close is called once":
		async (serve) => {
			const closed: [number, string, boolean][] = [];
			const app = bartok().get("/socket", ({ request }) =>
				webSocket(request, {
					onMessage(peer) {
						peer.send("last");
						peer.close(4001, "done");
						// Nothing is sent after it.
						peer.send("never");
						assert.equal(peer.closed, true);
					},
					onClose: (peer, code, reason) =>
						closed.push([code, reason, peer.closed]),
				}),
			);
			const server = serve(app, QUIET);
			await server.ready;

			const client = await Client.connect(`${originOf(server)}/socket`);
			client.send("go");
			assert.equal(await client.next(), "last");
			assert.equal(await client.next(), null);
			assert.deepEqual(await client.closed, { code: 4001, reason: "done" });

			await until("close was called", () => closed.length !== 0);
			await sleep(20);
			assert.deepEqual(closed, [[4001, "done", true]]);

			await within(server.close({ force: true }), 2000, "close()");
		},

	"a message that is too large closes the connection": async (serve) => {
		const got: number[] = [];
		const closed: number[] = [];
		const app = bartok().get("/socket", ({ request }) =>
			webSocket(request, {
				maxMessageBytes: 1000,
				onMessage: (_peer, data) => void got.push(data.length),
				onClose: (_peer, code) => void closed.push(code),
			}),
		);
		const server = serve(app, QUIET);
		await server.ready;

		const client = await Client.connect(`${originOf(server)}/socket`);
		client.send("x".repeat(1000));
		await until("the message that fits arrived", () => got.length === 1);

		client.send("x".repeat(1001));
		const { code } = await within(client.closed, 2000, "the close");
		assert.equal(code, 1009);
		await until("close was called", () => closed.length !== 0);
		assert.deepEqual(got, [1000]);

		await within(server.close({ force: true }), 2000, "close()");
	},

	"what a message's function throws is reported, and closes the connection":
		async (serve) => {
			const reported: unknown[] = [];
			const app = bartok().get("/socket", ({ request }) =>
				webSocket(request, {
					onMessage(_peer, data): Awaitable<void> {
						if (data === "later") {
							return Promise.reject(new Error("rejected"));
						}
						throw new Error("thrown");
					},
				}),
			);
			const server = serve(app, {
				...QUIET,
				onUnhandledError: (error) => void reported.push(error),
			});
			await server.ready;
			const origin = originOf(server);

			const first = await Client.connect(`${origin}/socket`);
			first.send("now");
			assert.equal((await within(first.closed, 2000, "the close")).code, 1011);

			const second = await Client.connect(`${origin}/socket`);
			second.send("later");
			assert.equal((await within(second.closed, 2000, "the close")).code, 1011);

			assert.deepEqual(
				reported.map((error) => (error as Error).message),
				["thrown", "rejected"],
			);

			await within(server.close({ force: true }), 2000, "close()");
		},

	"a server that closes gives each peer a last word, and closes it": async (
		serve,
	) => {
		const said: string[] = [];
		const hub = new WebSocketHub({
			shutdown(peer) {
				peer.send("closing");
				said.push("shutdown");
			},
			close: (_peer, code) => void said.push(`close ${code}`),
		});
		const server = serve(bartok().get("/socket", hub.handler), QUIET);
		await server.ready;

		const client = await Client.connect(`${originOf(server)}/socket`);
		await until("the peer is open", () => hub.peers.size === 1);

		const closing = server.close();
		assert.equal(await client.next(), "closing");
		const { code } = await within(client.closed, 2000, "the close");
		assert.equal(code, 1001);

		await within(closing, 3000, "close()");
		await until("close was called", () => said.length === 2);
		assert.deepEqual(said, ["shutdown", "close 1001"]);
		assert.equal(hub.peers.size, 0);
	},

	"messages sent in one go reach a client that reads, though they are more than may wait":
		async (serve) => {
			const closed: number[] = [];
			const piece = "x".repeat(40 * 1024);
			const app = bartok().get("/socket", ({ request }) =>
				webSocket(request, {
					// The default, said here for what the check is about.
					maxBufferBytesPerClient: 64 * 1024,
					onOpen(peer) {
						// Nothing has tried to send the first when the third is
						// sent: that they wait says nothing of the client.
						for (let i = 0; i < 3; i++) peer.send(piece);
						peer.send("done");
					},
					onClose: (_peer, code) => void closed.push(code),
				}),
			);
			const server = serve(app, QUIET);
			await server.ready;

			const client = await Client.connect(`${originOf(server)}/socket`);
			for (let i = 0; i < 3; i++) {
				assert.equal((await client.next())?.length, piece.length);
			}
			assert.equal(await client.next(), "done");
			assert.deepEqual(closed, []);

			await client.close();
			await within(server.close({ force: true }), 2000, "close()");
		},

	"a client that does not read is closed when too much waits for it": async (
		serve,
	) => {
		const closed: number[] = [];
		const hub = new WebSocketHub({
			maxBufferBytesPerClient: 256 * 1024,
			close: (_peer, code) => void closed.push(code),
		});
		const server = serve(bartok().get("/socket", hub.handler), QUIET);
		await server.ready;

		// A client that connects and then reads nothing.
		const { status, socket } = await handshake(originOf(server), "/socket");
		assert.equal(status, 101);
		socket.pause();
		await until("the peer is open", () => hub.peers.size === 1);
		const [peer] = hub.peers;

		// More than the buffers between the two can take, in pieces that
		// each fit by themselves.
		const piece = encode("x".repeat(64 * 1024));
		for (let i = 0; i < 4096 && !peer!.closed; i++) {
			hub.broadcast(piece);
			if (i % 64 === 63) await sleep(1);
		}

		assert.equal(peer!.closed, true);
		await until("close was called", () => closed.length !== 0);
		assert.equal(hub.peers.size, 0);

		socket.destroy();
		await within(server.close({ force: true }), 2000, "close()");
	},

	"pingInterval sends pings": async (serve, runtime) => {
		// A program cannot send one on Deno.
		if (runtime === "deno") return;

		const hub = new WebSocketHub({ pingInterval: 20 });
		const server = serve(bartok().get("/socket", hub.handler), QUIET);
		await server.ready;

		const { status, socket, rest } = await handshake(
			originOf(server),
			"/socket",
		);
		assert.equal(status, 101);

		// A ping is a frame whose first byte is 0x89.
		await until("a ping came", () =>
			rest.some((chunk) => chunk.includes(0x89)),
		);

		socket.destroy();
		await until("the peer is closed", () => hub.peers.size === 0);
		await within(server.close({ force: true }), 2000, "close()");
	},
};

export const CHECKS = Object.keys(checks);

export function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	return runChecks(checks, serve, runtime);
}
