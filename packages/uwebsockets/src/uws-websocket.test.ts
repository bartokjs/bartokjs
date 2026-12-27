// WebSockets on uWebSockets.js: the checks that `@bartokjs/ws` runs on
// Node, Bun and Deno, here against the `serve()` of this package and
// against a server of the library that the program made itself, both in
// this process, with the client of Node. And what only this adapter has.
import { connect } from "node:net";
import {
	bartok,
	text,
	UPGRADE,
	BartokResponse,
	type UpgradeBody,
} from "bartokjs";
import {
	App,
	us_listen_socket_close,
	us_socket_local_port,
	type us_listen_socket,
} from "uWebSockets.js";
import { describe, expect, test } from "vitest";
import type {
	ServeFn,
	Server,
} from "../../bartokjs/src/serve/serve-interface.ts";
import { checks } from "../../ws/src/fixture-main.ts";
import { webSocket } from "../../ws/src/index.ts";
import { serve } from "./serve.ts";
import {
	createUWebSocketsBehavior,
	createUWebSocketsHandler,
} from "./uws-handler.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// What the handler of `/slow` waits for, where a test says so.
let held: Promise<void> | undefined;

// What the checks need of a `serve()`, for an app of the library that
// the program made itself: a server on a free port that can be closed, and
// that says when it closes.
const byHand: ServeFn = (app, options = {}) => {
	const closing = new AbortController();
	const handle = createUWebSocketsHandler(
		"createHandler" in app ? app.createHandler() : app,
		{
			onUnhandledError: options.onUnhandledError,
			closingSignal: closing.signal,
		},
	);

	let listening: us_listen_socket | false = false;
	const uws = App()
		.ws("/*", createUWebSocketsBehavior(handle))
		.any("/*", handle)
		.listen("127.0.0.1", 0, (socket) => {
			listening = socket;
		});
	if (!listening) throw new Error("uWebSockets.js could not listen");

	let closed: Promise<void> | undefined;
	return {
		runtime: "node",
		ready: Promise.resolve(),
		address: { hostname: "127.0.0.1", port: us_socket_local_port(listening) },
		close: (how?: { force?: boolean }) =>
			(closed ??= (async () => {
				closing.abort();
				if (listening) us_listen_socket_close(listening);
				// Time for a last word, unless told not to wait.
				if (!how?.force) await sleep(100);
				uws.close();
			})()),
	} as unknown as Server;
};

describe.each([
	{ name: "serve()", serve: serve as ServeFn },
	{ name: "an app of the library", serve: byHand },
])("WebSockets on uWebSockets.js, with $name", ({ serve }) => {
	test.each(Object.entries(checks))("%s", async (_name, check) => {
		await check(serve, "node");
	});
});

describe("what only uWebSockets.js has", () => {
	// A handshake by hand: the first line of the answer.
	function ask(port: number, path: string, leaveAfter = 150): Promise<string> {
		return new Promise((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
				);
			});
			let got = "";
			socket.on("data", (chunk) => (got += chunk.toString("latin1")));
			socket.on("error", () => {});
			setTimeout(() => {
				socket.destroy();
				resolve(got.split("\r\n")[0]!);
			}, leaveAfter);
		});
	}

	const opened: string[] = [];

	function listen(
		make: (handle: ReturnType<typeof createUWebSocketsHandler>) => void,
		reported: unknown[],
	) {
		const app = bartok()
			.get("/socket", ({ request }) => webSocket(request))
			.get("/slow", async ({ request }) => {
				await (held ?? sleep(100));
				return webSocket(request, {
					onOpen: () => void opened.push("slow"),
				});
			})
			.get("/throws", () => {
				const body: UpgradeBody = {
					[UPGRADE]: () => {
						throw new Error("thrown by the upgrade");
					},
					// oxlint-disable-next-line require-yield
					async *[Symbol.asyncIterator]() {
						throw new Error("read as a stream");
					},
				};
				return new BartokResponse(body, { status: 101 });
			})
			.get("/plain", () => text("plain"));
		make(
			// An app in place of its handler, as `serve()` takes one.
			createUWebSocketsHandler(app, {
				onUnhandledError: (error) => void reported.push(error),
			}),
		);
	}

	test("a request for a WebSocket that came by a route is answered with a 501, and reported", async () => {
		const reported: unknown[] = [];
		let listening: us_listen_socket | false = false;
		let uws!: ReturnType<typeof App>;
		listen((handle) => {
			// No behavior: the route alone.
			uws = App()
				.any("/*", handle)
				.listen("127.0.0.1", 0, (socket) => {
					listening = socket;
				});
		}, reported);

		try {
			const port = us_socket_local_port(listening as us_listen_socket);
			expect(await ask(port, "/socket")).toBe("HTTP/1.1 501 Not Implemented");
			expect(reported).toHaveLength(1);
			expect((reported[0] as Error).message).toMatch(
				/createUWebSocketsBehavior/,
			);
		} finally {
			uws.close();
		}
	});

	test("with the behavior, a route that answers otherwise is answered as it is", async () => {
		const reported: unknown[] = [];
		let listening: us_listen_socket | false = false;
		let uws!: ReturnType<typeof App>;
		listen((handle) => {
			uws = App()
				.ws("/*", createUWebSocketsBehavior(handle))
				.any("/*", handle)
				.listen("127.0.0.1", 0, (socket) => {
					listening = socket;
				});
		}, reported);

		try {
			const port = us_socket_local_port(
				listening as unknown as us_listen_socket,
			);
			expect(await ask(port, "/plain")).toBe("HTTP/1.1 200 OK");
			expect(await ask(port, "/nowhere")).toBe("HTTP/1.1 404 Not Found");
			expect(await ask(port, "/socket")).toBe(
				"HTTP/1.1 101 Switching Protocols",
			);
			expect(reported).toEqual([]);

			// What the function of a mark throws is reported, and the
			// connection is closed.
			expect(await ask(port, "/throws")).toBe("");
			expect(reported).toEqual([new Error("thrown by the upgrade")]);
		} finally {
			uws.close();
		}
	});

	// The library does not let a response be upgraded whose client is gone.
	test("a client that leaves while the handler waits is not upgraded", async () => {
		const reported: unknown[] = [];
		let listening: us_listen_socket | false = false;
		let uws!: ReturnType<typeof App>;
		listen((handle) => {
			uws = App()
				.ws("/*", createUWebSocketsBehavior(handle))
				.any("/*", handle)
				.listen("127.0.0.1", 0, (socket) => {
					listening = socket;
				});
		}, reported);

		try {
			const port = us_socket_local_port(
				listening as unknown as us_listen_socket,
			);

			// One that stays is upgraded after the wait.
			expect(await ask(port, "/slow", 250)).toBe(
				"HTTP/1.1 101 Switching Protocols",
			);
			expect(opened).toEqual(["slow"]);

			// One that leaves in the middle of it is not, and nothing is
			// said of it: a client may leave. The handler waits until the
			// client is gone and the server has had the time to hear of it,
			// and not for a time that the client has to leave within.
			let letGo!: () => void;
			held = new Promise<void>((resolve) => (letGo = resolve));
			expect(await ask(port, "/slow", 30)).toBe("");
			await sleep(50);
			letGo();
			held = undefined;
			await sleep(100);
			expect(opened).toEqual(["slow"]);
			expect(reported).toEqual([]);

			// And the server is as it was.
			expect(await ask(port, "/socket")).toBe(
				"HTTP/1.1 101 Switching Protocols",
			);
		} finally {
			uws.close();
		}
	});
});
