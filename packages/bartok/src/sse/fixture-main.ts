// What the fixtures of server-sent events run, each with the `serve` of
// its runtime: checks of a source behind a real server, with a client in
// the same runtime. The tests start a fixture and read what it prints.
import assert from "node:assert/strict";
import { connect, type ClientHttp2Session } from "node:http2";
import { bartok } from "../http.ts";
import { text } from "../response.ts";
import {
	originOf,
	QUIET,
	runChecks,
	sleep,
	within,
	type Check,
	type Runtime,
} from "../serve/fixture-main.ts";
import type { ServeFn } from "../serve/serve-interface.ts";
import { ServerSentEventsSource, type ServerSentEventsPeer } from "./sse.ts";

// A client of an event stream: reads one event at a time.
class Client {
	readonly response: Response;
	#reader: ReadableStreamDefaultReader<Uint8Array>;
	#controller: AbortController;
	#decoder = new TextDecoder();
	#buffer = "";

	static async connect(url: string, init: RequestInit = {}): Promise<Client> {
		const controller = new AbortController();
		const response = await within(
			fetch(url, { ...init, signal: controller.signal }),
			2000,
			"the response",
		);
		return new Client(response, controller);
	}

	constructor(response: Response, controller: AbortController) {
		this.response = response;
		this.#controller = controller;
		this.#reader = response.body!.getReader();
	}

	/** The text of the next event, or `null` at the end of the stream. */
	async next(): Promise<string | null> {
		for (;;) {
			const end = this.#buffer.indexOf("\n\n");
			if (end !== -1) {
				const event = this.#buffer.slice(0, end);
				this.#buffer = this.#buffer.slice(end + 2);
				// A comment is not an event.
				if (event.startsWith(":")) continue;
				return event;
			}

			const { done, value } = await within(
				this.#reader.read(),
				5000,
				"an event",
			);
			if (done) return null;
			this.#buffer += this.#decoder.decode(value, { stream: true });
		}
	}

	/** Goes away, as a browser does when its page is closed. */
	leave(): void {
		this.#controller.abort();
	}
}

// A client of an event stream over HTTP/2: one stream of a session, which
// can have many.
class Http2Client {
	readonly headers: Record<string, unknown>;
	#stream: ReturnType<ClientHttp2Session["request"]>;
	#chunks: AsyncIterator<string>;
	#buffer = "";

	static connect(session: ClientHttp2Session, path: string) {
		const stream = session.request({ ":path": path });
		stream.setEncoding("utf8");
		return within(
			new Promise<Http2Client>((resolve, reject) => {
				stream.on("response", (headers) =>
					resolve(new Http2Client(stream, headers)),
				);
				stream.on("error", reject);
			}),
			2000,
			"the response",
		);
	}

	constructor(
		stream: ReturnType<ClientHttp2Session["request"]>,
		headers: Record<string, unknown>,
	) {
		this.headers = headers;
		this.#stream = stream;
		this.#chunks = (stream as AsyncIterable<string>)[Symbol.asyncIterator]();
	}

	/** The text of the next event, or `null` at the end of the stream. */
	async next(): Promise<string | null> {
		for (;;) {
			const end = this.#buffer.indexOf("\n\n");
			if (end !== -1) {
				const event = this.#buffer.slice(0, end);
				this.#buffer = this.#buffer.slice(end + 2);
				// A comment is not an event.
				if (event.startsWith(":")) continue;
				return event;
			}

			const { done, value } = await within(
				this.#chunks.next(),
				5000,
				"an event",
			);
			if (done) return null;
			this.#buffer += value;
		}
	}

	/** Lets go of this stream alone: the session stays. */
	leave(): void {
		this.#stream.close();
	}
}

// Waits for something that happens soon, but not at once.
async function until(what: string, test: () => boolean): Promise<void> {
	for (let i = 0; i < 200; i++) {
		if (test()) return;
		await sleep(10);
	}
	throw new Error(`Never happened: ${what}`);
}

const checks: Record<string, Check> = {
	"events reach the client when they are sent, not when the stream ends":
		async (serve) => {
			const source = new ServerSentEventsSource({
				open: (peer) => peer.sendMessage("hello"),
			});
			const server = serve(bartok().get("/events", source.handler), QUIET);
			await server.ready;

			const client = await Client.connect(`${originOf(server)}/events`);
			assert.equal(client.response.status, 200);
			assert.equal(
				client.response.headers.get("content-type"),
				"text/event-stream",
			);
			assert.equal(client.response.headers.get("cache-control"), "no-cache");
			assert.equal(await client.next(), "data: hello");
			assert.equal(source.peers.size, 1);

			source.broadcast({ event: "tick", data: "1", id: "a" });
			assert.equal(await client.next(), "event: tick\ndata: 1\nid: a");
			source.broadcast({ data: "two\nlines" });
			assert.equal(await client.next(), "data: two\ndata: lines");

			client.leave();
			await within(server.close({ force: true }), 2000, "close()");
		},

	"a client that goes away closes its peer": async (serve) => {
		const closed: ServerSentEventsPeer[] = [];
		const source = new ServerSentEventsSource({
			open: (peer) => peer.sendMessage("hello"),
			close: (peer) => closed.push(peer),
		});
		const server = serve(bartok().get("/events", source.handler), QUIET);
		await server.ready;

		const stays = await Client.connect(`${originOf(server)}/events`);
		const leaves = await Client.connect(`${originOf(server)}/events`);
		await stays.next();
		await leaves.next();
		assert.equal(source.peers.size, 2);

		leaves.leave();
		await until("the peer is closed", () => source.peers.size === 1);
		assert.equal(closed.length, 1);
		assert.equal(closed[0]!.closed, true);

		// The other one is still there.
		source.broadcast({ data: "still here" });
		assert.equal(await stays.next(), "data: still here");

		stays.leave();
		await until("the other peer is closed", () => source.peers.size === 0);
		await within(server.close({ force: true }), 2000, "close()");
	},

	"the client has the response before there is an event, and can go away then":
		async (serve) => {
			const source = new ServerSentEventsSource();
			const server = serve(bartok().get("/events", source.handler), QUIET);
			await server.ready;

			// Nothing is sent, and still there is a response: an
			// `EventSource` is open from here on.
			const client = await Client.connect(`${originOf(server)}/events`);
			assert.equal(client.response.status, 200);
			await until("the peer is open", () => source.peers.size === 1);

			client.leave();
			await until("the peer is closed", () => source.peers.size === 0);
			await within(server.close({ force: true }), 2000, "close()");
		},

	"peer.close() ends the response after what was sent": async (serve) => {
		const source = new ServerSentEventsSource({
			open(peer) {
				peer.sendMessage("one");
				peer.sendMessage("two");
				peer.close();
			},
		});
		const server = serve(bartok().get("/events", source.handler), QUIET);
		await server.ready;

		const client = await Client.connect(`${originOf(server)}/events`);
		assert.equal(await client.next(), "data: one");
		assert.equal(await client.next(), "data: two");
		assert.equal(await client.next(), null);
		assert.equal(source.peers.size, 0);

		await within(server.close(), 2000, "close()");
	},

	"a HEAD gets the headers and opens no peer": async (serve) => {
		let opened = 0;
		const source = new ServerSentEventsSource({ open: () => void opened++ });
		const server = serve(bartok().get("/events", source.handler), QUIET);
		await server.ready;

		const response = await within(
			fetch(`${originOf(server)}/events`, { method: "HEAD" }),
			2000,
			"the response",
		);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("content-type"), "text/event-stream");
		assert.equal(await response.text(), "");
		await sleep(50);
		assert.equal(opened, 0);
		assert.equal(source.peers.size, 0);

		await within(server.close(), 2000, "close()");
	},

	"upgrade answers in place of the stream": async (serve) => {
		const source = new ServerSentEventsSource<string>({
			upgrade: ({ request }) =>
				request.headers.get("authorization") ??
				text("Who are you?", { status: 401 }),
			open: (peer) => peer.sendMessage(`hello ${peer.data}`),
		});
		const server = serve(bartok().get("/events", source.handler), QUIET);
		await server.ready;

		const refused = await fetch(`${originOf(server)}/events`);
		assert.equal(refused.status, 401);
		assert.equal(await refused.text(), "Who are you?");
		assert.equal(source.peers.size, 0);

		const client = await Client.connect(`${originOf(server)}/events`, {
			headers: { authorization: "ada" },
		});
		assert.equal(await client.next(), "data: hello ada");

		client.leave();
		await within(server.close({ force: true }), 2000, "close()");
	},

	"over HTTP/2: events arrive as they are sent, on streams of one connection":
		async (serve, runtime) => {
			// Bun has no server for HTTP/2.
			if (runtime === "bun") return;

			const source = new ServerSentEventsSource({
				open: (peer) => peer.sendMessage("hello"),
				shutdown: (peer) => peer.sendMessage("bye"),
			});
			const server = serve(bartok().get("/events", source.handler), {
				...QUIET,
				http2: true,
			});
			await server.ready;

			const session = connect(originOf(server));
			session.on("error", () => {});
			try {
				const stays = await Http2Client.connect(session, "/events");
				assert.equal(stays.headers[":status"], 200);
				assert.equal(stays.headers["content-type"], "text/event-stream");
				assert.equal(stays.headers["cache-control"], "no-cache");
				// Not allowed in HTTP/2.
				assert.equal(stays.headers.connection, undefined);
				assert.equal(await stays.next(), "data: hello");

				const leaves = await Http2Client.connect(session, "/events");
				assert.equal(await leaves.next(), "data: hello");
				assert.equal(source.peers.size, 2);

				source.broadcast({ event: "tick", data: "1", id: "a" });
				assert.equal(await stays.next(), "event: tick\ndata: 1\nid: a");
				assert.equal(await leaves.next(), "event: tick\ndata: 1\nid: a");

				// A stream that is let go of closes its peer, and the other
				// stream of the connection goes on.
				leaves.leave();
				await until("the peer is closed", () => source.peers.size === 1);
				source.broadcast({ data: "still here" });
				assert.equal(await stays.next(), "data: still here");

				// A server that closes says its last word and ends the stream.
				const closing = server.close();
				assert.equal(await stays.next(), "data: bye");
				assert.equal(await stays.next(), null);
				await within(closing, 2000, "close()");
				assert.equal(source.peers.size, 0);
			} finally {
				session.destroy();
			}
		},

	"a server that closes lets shutdown say a last word, and does not wait for the clients":
		async (serve) => {
			const source = new ServerSentEventsSource({
				open: (peer) => peer.sendMessage("hello"),
				shutdown: (peer) => peer.send({ event: "bye", data: "closing" }),
			});
			const server = serve(bartok().get("/events", source.handler), QUIET);
			await server.ready;

			const clients = [
				await Client.connect(`${originOf(server)}/events`),
				await Client.connect(`${originOf(server)}/events`),
			];
			for (const client of clients) await client.next();

			// Not forced: the streams end by themselves.
			const closing = server.close();
			for (const client of clients) {
				assert.equal(await client.next(), "event: bye\ndata: closing");
				assert.equal(await client.next(), null);
			}
			await within(closing, 2000, "close()");
			assert.equal(source.peers.size, 0);
		},

	"a stream that is silent for longer than the server waits stays open": async (
		serve,
		runtime,
	) => {
		const source = new ServerSentEventsSource({
			open: (peer) => peer.sendMessage("hello"),
		});
		// Bun's server closes a connection that is silent for this many
		// seconds, give or take a few: with 2 a stream was cut within 6 when
		// it was tried without what the source does about it. The others
		// have no such option, and no such limit.
		const options = { ...QUIET, idleTimeout: 2 };
		const server = serve(bartok().get("/events", source.handler), options);
		await server.ready;

		const client = await Client.connect(`${originOf(server)}/events`);
		await client.next();
		await sleep(runtime === "bun" ? 6000 : 100);
		assert.equal(source.peers.size, 1);

		source.broadcast({ data: "still here" });
		assert.equal(await client.next(), "data: still here");

		client.leave();
		await within(server.close({ force: true }), 2000, "close()");
	},

	"many events to many clients arrive in order": async (serve) => {
		const source = new ServerSentEventsSource();
		const server = serve(bartok().get("/events", source.handler), QUIET);
		await server.ready;

		const clients = await Promise.all(
			Array.from({ length: 20 }, () =>
				Client.connect(`${originOf(server)}/events`),
			),
		);
		await until("all are open", () => source.peers.size === 20);

		for (let i = 0; i < 500; i++) source.broadcast({ data: String(i) });

		for (const client of clients) {
			for (let i = 0; i < 500; i++) {
				assert.equal(await client.next(), `data: ${i}`);
			}
			client.leave();
		}

		await until("all are closed", () => source.peers.size === 0);
		await within(server.close({ force: true }), 2000, "close()");
	},
};

/** The names of the checks, for the tests to have one test for each. */
export const CHECKS = Object.keys(checks);

export function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	return runChecks(checks, serve, runtime);
}
