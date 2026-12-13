// The WebSockets of `@bartokjs/ws` in workerd, the runtime of Cloudflare
// Workers, through Miniflare: a connection is one end of a `WebSocketPair`
// there, which the worker answers with.
//
// A connection of a worker belongs to the request that made it: another
// request may not send to it. So one connection by itself is tried in the
// worker, and a source with many in a Durable Object (`/room`), where all
// the connections are in one place.
//
// workerd is the runtime and not the platform: what Cloudflare's edge does
// to a handshake, and how long it keeps a connection, is not seen here.
import { spawn, type ChildProcess } from "node:child_process";
import { connect } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

let child: ChildProcess;
let origin: string;
let port: number;

beforeAll(async () => {
	child = spawn(
		"node",
		[
			new URL("./runner.ts", import.meta.url).pathname,
			"ws-worker.ts",
			JSON.stringify({ durableObjects: { ROOM: "Room" } }),
		],
		{ stdio: ["pipe", "pipe", "inherit"] },
	);

	port = await new Promise<number>((resolve, reject) => {
		child.stdout!.once("data", (chunk: Buffer) => {
			const found = /port (\d+)/.exec(chunk.toString());
			if (found) resolve(Number(found[1]));
			else reject(new Error(`Unexpected output: ${chunk.toString()}`));
		});
		child.once("exit", (code) => {
			reject(new Error(`The server stopped with code ${code}`));
		});
	});
	origin = `http://127.0.0.1:${port}`;
}, 30_000);

afterAll(async () => {
	if (child.exitCode !== null) return;
	const ended = new Promise((resolve) => child.once("exit", resolve));
	child.stdin!.end();
	await ended;
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function seen(room = ""): Promise<{
	closed: [string, number, string][];
	reported: string[];
	peers: number;
}> {
	return (await (await fetch(`${origin}${room}/seen`)).json()) as never;
}

// The client of Node, with what it got in the order that it came.
class Client {
	readonly socket: WebSocket;
	readonly closed: Promise<{ code: number; reason: string }>;
	#got: (string | Uint8Array)[] = [];
	#wake: (() => void) | undefined;
	#over = false;

	static async connect(path: string, protocols?: string[]): Promise<Client> {
		const client = new Client(path, protocols);
		await new Promise<void>((resolve, reject) => {
			client.socket.addEventListener("open", () => resolve());
			client.socket.addEventListener("error", () =>
				reject(new Error("The client could not connect")),
			);
		});
		return client;
	}

	constructor(path: string, protocols?: string[]) {
		const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, protocols);
		socket.binaryType = "arraybuffer";
		this.socket = socket;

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
	async next(): Promise<string | Uint8Array | null> {
		for (;;) {
			if (this.#got.length !== 0) return this.#got.shift()!;
			if (this.#over) return null;
			await new Promise<void>((resolve) => (this.#wake = resolve));
		}
	}

	close(code?: number, reason?: string): Promise<{ code: number }> {
		this.socket.close(code, reason);
		return this.closed;
	}
}

// A handshake by hand: the head of the answer.
function handshake(path: string, headers = ""): Promise<string> {
	return new Promise((resolve, reject) => {
		const socket = connect(port, "127.0.0.1", () => {
			socket.write(
				`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${headers}\r\n`,
			);
		});
		let got = "";
		socket.on("data", (chunk: Buffer) => {
			got += chunk.toString("latin1");
			const end = got.indexOf("\r\n\r\n");
			if (end === -1) return;
			socket.destroy();
			resolve(got.slice(0, end));
		});
		socket.on("error", reject);
	});
}

const statusOf = (head: string) => Number(head.split(" ")[1]);

describe("WebSockets in workerd", () => {
	test("a text and bytes go both ways, each as what it is", async () => {
		const client = await Client.connect("/echo");
		expect(await client.next()).toBe("welcome");

		client.socket.send("a text, with ünicode");
		expect(await client.next()).toBe("a text, with ünicode");

		client.socket.send(new Uint8Array([0, 1, 2, 255]));
		expect(await client.next()).toEqual(new Uint8Array([0, 1, 2, 255]));

		await client.close(4000, "bye");
		await sleep(50);
		expect((await seen()).closed).toEqual([["echo", 4000, "bye"]]);
	});

	test("in a Durable Object, a source has its peers, their data from upgrade, and broadcasts", async () => {
		const ada = await Client.connect("/room/chat?name=ada");
		const bob = await Client.connect("/room/chat?name=bob");
		expect(await ada.next()).toBe("hello ada");
		expect(await bob.next()).toBe("hello bob");
		expect((await seen("/room")).peers).toBe(2);

		ada.socket.send("hi");
		expect(await bob.next()).toBe("ada: hi");

		// The source closes a peer, with a code and a reason.
		bob.socket.send("leave");
		expect(await bob.closed).toEqual({ code: 4001, reason: "asked to" });

		await ada.close();
		await sleep(50);
		const { closed, peers, reported } = await seen("/room");
		expect(peers).toBe(0);
		expect(closed).toContainEqual(["bob", 4001, "asked to"]);
		expect(closed).toHaveLength(2);
		expect(reported).toEqual([]);
	});

	test("in the worker, a peer of another request cannot be sent to: that is reported, and the peer is given up", async () => {
		await seen();
		const ada = await Client.connect("/chat?name=ada");
		const bob = await Client.connect("/chat?name=bob");
		expect(await ada.next()).toBe("hello ada");
		expect(await bob.next()).toBe("hello bob");

		ada.socket.send("hi");
		await sleep(100);
		const { closed, peers, reported } = await seen();
		expect(reported).toHaveLength(1);
		expect(reported[0]).toMatch(/on behalf of a different request/);
		expect(closed).toEqual([["bob", 1006, ""]]);
		expect(peers).toBe(1);

		await ada.close();
		await bob.close();
	});

	test("what upgrade answers is the answer", async () => {
		expect(statusOf(await handshake("/chat"))).toBe(401);
	});

	test("the answer to the handshake has the headers of the response, after every hook", async () => {
		const head = await handshake("/chat?name=eve");

		expect(statusOf(head)).toBe(101);
		expect(head).toMatch(/\r\nx-source: here(\r\n|$)/i);
		expect(head).toMatch(/\r\nx-hook: ran(\r\n|$)/i);
	});

	test("a subprotocol is the first that the client offers and the source speaks", async () => {
		const client = await Client.connect("/chat?name=carol", ["v1", "v2"]);
		expect(client.socket.protocol).toBe("v1");
		await client.close();

		const none = await handshake(
			"/chat?name=dan",
			"Sec-WebSocket-Protocol: v9\r\n",
		);
		expect(statusOf(none)).toBe(101);
		expect(none).not.toMatch(/sec-websocket-protocol/i);
	});

	test("a request that asks for no WebSocket is answered with a 426", async () => {
		const response = await fetch(`${origin}/echo`);

		expect(response.status).toBe(426);
		await response.body?.cancel();
	});

	test("a page of another origin is refused", async () => {
		expect(
			statusOf(await handshake("/echo", "Origin: https://evil.example\r\n")),
		).toBe(403);
		expect(statusOf(await handshake("/echo", `Origin: ${origin}\r\n`))).toBe(
			101,
		);
	});

	test("a message that is too large closes the connection", async () => {
		const client = await Client.connect("/echo");
		await client.next();

		client.socket.send("x".repeat(1001));
		expect((await client.closed).code).toBe(1009);
	});

	test("what a message's function throws is reported, and closes the connection", async () => {
		await seen();
		const client = await Client.connect("/echo");
		await client.next();

		client.socket.send("throw");
		expect((await client.closed).code).toBe(1011);
		expect((await seen()).reported).toEqual(["thrown by a message"]);
	});
});
