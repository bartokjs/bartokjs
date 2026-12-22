import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect as connectTls } from "node:tls";
import type { Duplex } from "node:stream";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { chain } from "../http.ts";
import type { BartokRequest } from "../request.ts";
import {
	BartokResponse,
	text,
	UPGRADE,
	type SerializedResponse,
	type Upgrade,
	type UpgradeBody,
} from "../response.ts";
import { serve } from "../serve/serve-node.ts";
import {
	createNodeListener,
	createNodeUpgradeListener,
} from "./node-listener.ts";

// A response whose body takes the connection over, as a package for
// another protocol makes it.
function upgrading(upgrade: Upgrade): BartokResponse {
	const body: UpgradeBody = {
		[UPGRADE]: upgrade,
		// eslint-disable-next-line require-yield
		async *[Symbol.asyncIterator]() {
			throw new Error("read as a stream");
		},
	};
	const response = new BartokResponse(body, { status: 101 });
	response.headers.set("x-from", "the handler");
	return response;
}

// Speaks a protocol of its own on the connection: a line that says what
// the function was given, and then every line back in capitals.
const shout: Upgrade = (request, response) => {
	const adapter = request.adapter as {
		name: string;
		upgrade?: { socket: Duplex; head: Buffer };
	};
	const { socket, head } = adapter.upgrade!;
	calls.push(`${adapter.name} ${request.path} ${response.status}`);
	socket.write(
		"HTTP/1.1 101 Switching Protocols\r\n" +
			`x-from: ${response.headers.get("x-from")}\r\n` +
			`x-hook: ${response.headers.get("x-hook")}\r\n` +
			`x-head: ${head.length}\r\n\r\n`,
	);
	socket.on("data", (chunk: Buffer) => {
		socket.write(chunk.toString().toUpperCase());
	});
	socket.on("end", () => socket.end());
	socket.on("error", () => {});
};

const calls: string[] = [];
const errors: unknown[] = [];
// Lets the handler of `/held` answer, once it holds a request.
let release: (() => void) | undefined;

const handler = chain()
	.afterSerialization((response) => {
		response.headers.set("x-hook", "ran");
	})
	.createHandler(
		({ request }) => {
			switch (request.path) {
				case "/":
					return text("Hi");
				case "/shout":
					return upgrading(shout);
				case "/shout-later":
					return new Promise<SerializedResponse>((resolve) => {
						setTimeout(() => resolve(upgrading(shout)), 10);
					});
				case "/held":
					return new Promise<SerializedResponse>((resolve) => {
						release = () => resolve(upgrading(shout));
					});
				case "/refused":
					return text("No", { status: 403 });
				case "/throws":
					return upgrading(() => {
						throw new Error("thrown by the upgrade");
					});
				case "/rejects":
					return upgrading(() =>
						Promise.reject(new Error("rejected by the upgrade")),
					);
				case "/echo":
					return Promise.resolve(request.text(1024)).then((body) =>
						text(`${request.method} ${body}`),
					);
				default:
					return text("Not here", { status: 404 });
			}
		},
		{ onUnhandledError: (error) => errors.push(error) },
	);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Sends what a client would, and gives what came back and whether the
// server ended the connection. `then` is sent when the first answer came.
function talk(
	port: number,
	path: string,
	then?: string,
	method = "GET",
	more = "",
): Promise<{ got: string; ended: boolean }> {
	return new Promise((resolve) => {
		const socket = connect(port, "127.0.0.1", () => {
			socket.write(
				`${method} ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${more}\r\n`,
			);
		});
		let got = "";
		let ended = false;
		let said = false;
		socket.on("data", (chunk) => {
			got += chunk.toString();
			if (then && !said) {
				said = true;
				socket.write(then);
			}
		});
		socket.on("end", () => {
			ended = true;
		});
		socket.on("error", () => {});
		setTimeout(() => {
			socket.destroy();
			resolve({ got, ended });
		}, 150);
	});
}

describe("createNodeUpgradeListener()", () => {
	let server: Server;
	let port: number;

	beforeAll(async () => {
		server = createServer(createNodeListener(handler));
		server.on("upgrade", createNodeUpgradeListener(handler));
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		port = (server.address() as AddressInfo).port;
	});

	afterAll(() => {
		server.closeAllConnections();
		server.close();
	});

	test("gives the connection to a body that takes it over, and writes nothing", async () => {
		calls.length = 0;
		const { got, ended } = await talk(port, "/shout", "hello\n");

		expect(calls).toEqual(["node-http /shout 101"]);
		// Nothing of Node's own: no date, no `connection: close`.
		expect(got).toBe(
			"HTTP/1.1 101 Switching Protocols\r\n" +
				"x-from: the handler\r\n" +
				"x-hook: ran\r\n" +
				"x-head: 0\r\n\r\n" +
				"HELLO\n",
		);
		expect(ended).toBe(false);
	});

	test("does so for a handler that waits", async () => {
		calls.length = 0;
		const { got } = await talk(port, "/shout-later", "later\n");

		expect(calls).toEqual(["node-http /shout-later 101"]);
		expect(got).toContain("LATER\n");
	});

	test("writes any other response as it is, and closes the connection", async () => {
		const { got, ended } = await talk(port, "/refused");

		expect(got).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
		expect(got).toMatch(/\r\nx-hook: ran\r\n/);
		expect(got).toMatch(/\r\nConnection: close\r\n/i);
		expect(got).toMatch(/\r\n\r\nNo$/);
		expect(ended).toBe(true);
	});

	test("answers a path that nothing has", async () => {
		const { got, ended } = await talk(port, "/nowhere");

		expect(got).toMatch(/^HTTP\/1\.1 404 /);
		expect(ended).toBe(true);
	});

	test("reports what the function throws, and breaks the connection", async () => {
		errors.length = 0;
		const { got } = await talk(port, "/throws");

		expect(got).toBe("");
		expect(errors).toEqual([new Error("thrown by the upgrade")]);
	});

	test("reports a promise of the function that rejects, and breaks the connection", async () => {
		errors.length = 0;
		const { got } = await talk(port, "/rejects");

		expect(got).toBe("");
		expect(errors).toEqual([new Error("rejected by the upgrade")]);
	});

	// Nothing reads the connection while the handler runs, so nothing
	// sees a client leave: who takes the connection finds it gone.
	test("gives the function the connection of a client that left meanwhile", async () => {
		calls.length = 0;
		errors.length = 0;

		release = undefined;

		// The client leaves once the handler holds its request, and the
		// function is waited for: neither after some time, which a busy
		// machine may need more of.
		await new Promise<void>((resolve) => {
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					"GET /held HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
				);
				void (async () => {
					for (let n = 0; n < 400 && !release; n++) await sleep(5);
					socket.destroy();
					resolve();
				})();
			});
		});
		await sleep(30);
		release!();
		for (let n = 0; n < 400 && calls.length === 0; n++) await sleep(5);

		expect(calls).toEqual(["node-http /held 101"]);
		expect(errors).toEqual([]);
	});

	test("leaves a request that asks for nothing as it was", async () => {
		const response = await fetch(`http://127.0.0.1:${port}/`);

		expect(response.status).toBe(200);
		expect(response.headers.get("x-hook")).toBe("ran");
		expect(await response.text()).toBe("Hi");
	});
});

describe("a body that takes the connection over, without the listener", () => {
	let server: Server;
	let port: number;

	beforeAll(async () => {
		// Without a listener for `upgrade`, Node gives the request to the
		// listener of requests.
		server = createServer(createNodeListener(handler));
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		port = (server.address() as AddressInfo).port;
	});

	afterAll(() => {
		server.closeAllConnections();
		server.close();
	});

	test("is answered with a 501, and reported", async () => {
		calls.length = 0;
		errors.length = 0;
		const { got } = await talk(port, "/shout");

		expect(calls).toEqual([]);
		expect(got).toMatch(/^HTTP\/1\.1 501 Not Implemented\r\n/);
		// Nothing of the response that was not sent.
		expect(got).not.toMatch(/x-from|x-hook/);
		expect(errors).toHaveLength(1);
		expect((errors[0] as Error).message).toMatch(/createNodeUpgradeListener/);
	});
});

describe("serve() on Node", () => {
	test("listens for upgrades, and only for those to a WebSocket", async () => {
		const server = serve(handler, {
			port: 0,
			hostname: "127.0.0.1",
			gracefulShutdown: false,
		});
		await server.ready;
		const port = server.address!.port;

		try {
			calls.length = 0;
			const upgraded = await talk(port, "/shout", "served\n");
			expect(calls).toEqual(["node-http /shout 101"]);
			expect(upgraded.got).toContain("SERVED\n");

			// A request that asks for HTTP/2 on the way, with a body: it stays
			// a request, and its body is read.
			const other = await new Promise<string>((resolve) => {
				const socket = connect(port, "127.0.0.1", () => {
					socket.write(
						"POST /echo HTTP/1.1\r\nHost: x\r\nConnection: Upgrade, HTTP2-Settings\r\nUpgrade: h2c\r\nHTTP2-Settings: AAMAAABkAAQCAAAAAAIAAAAA\r\nContent-Length: 5\r\n\r\nhello",
					);
				});
				let got = "";
				socket.on("data", (chunk) => (got += chunk.toString()));
				setTimeout(() => {
					socket.destroy();
					resolve(got);
				}, 150);
			});
			expect(other).toMatch(/^HTTP\/1\.1 200 OK\r\n/);
			expect(other).toMatch(/\r\n\r\nPOST hello$/);

			// A connection that was taken over is closed with the others
			// when the server is told to close them.
			const left = new Promise<void>((resolve) => {
				const socket = connect(port, "127.0.0.1", () => {
					socket.write(
						"GET /shout HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
					);
				});
				socket.on("data", () => {});
				socket.on("error", () => {});
				socket.on("close", () => resolve());
			});
			await sleep(50);
			await server.close({ force: true });
			await left;
		} finally {
			await server.close({ force: true });
		}
	});
});

// A key and a certificate, if `openssl` is there to make them.
const tlsDir = mkdtempSync(join(tmpdir(), "bartok-upgrade-"));
const keyFile = join(tlsDir, "key.pem");
const certFile = join(tlsDir, "cert.pem");
const hasTls =
	spawnSync(
		"openssl",
		[
			..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost".split(
				" ",
			),
			"-keyout",
			keyFile,
			"-out",
			certFile,
		],
		{ stdio: "ignore" },
	).status === 0;

if (!hasTls && process.env.CI === "true") {
	throw new Error(
		"openssl is not there to make a certificate with, and in CI the tests with TLS are not skipped",
	);
}

afterAll(() => {
	rmSync(tlsDir, { recursive: true });
});

describe.skipIf(!hasTls)("serve() on Node with TLS", () => {
	// A browser asks for a WebSocket over HTTP/1.1, also of a server that
	// speaks HTTP/2 too.
	test.each([
		["on node:https", false],
		["on node:http2", true],
	])("listens for upgrades %s", async (_name, http2) => {
		const server = serve(handler, {
			port: 0,
			hostname: "127.0.0.1",
			gracefulShutdown: false,
			silent: true,
			http2,
			tls: {
				key: readFileSync(keyFile, "utf8"),
				cert: readFileSync(certFile, "utf8"),
			},
		});
		await server.ready;

		try {
			calls.length = 0;
			const got = await new Promise<string>((resolve) => {
				const socket = connectTls(
					{
						port: server.address!.port,
						host: "127.0.0.1",
						rejectUnauthorized: false,
						ALPNProtocols: ["http/1.1"],
					},
					() => {
						socket.write(
							"GET /shout HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
						);
					},
				);
				let got = "";
				let said = false;
				socket.on("data", (chunk) => {
					got += chunk.toString();
					if (!said) {
						said = true;
						socket.write("secure\n");
					}
				});
				socket.on("error", () => {});
				setTimeout(() => {
					socket.destroy();
					resolve(got);
				}, 200);
			});

			expect(calls).toEqual(["node-http /shout 101"]);
			expect(got).toMatch(/^HTTP\/1\.1 101 /);
			expect(got).toContain("SECURE\n");
		} finally {
			await server.close({ force: true });
		}
	});
});

// What a request is as the function sees it.
test("the request has the connection only when it came by the upgrade event", async () => {
	let seen: BartokRequest | undefined;
	let from: string | null = null;
	const peek = chain().createHandler(({ request }) => {
		seen = request;
		from = request.remoteAddress;
		return text("ok");
	});
	const server = createServer(createNodeListener(peek));
	server.on("upgrade", createNodeUpgradeListener(peek));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;

	try {
		await fetch(`http://127.0.0.1:${port}/`);
		expect((seen!.adapter as { upgrade?: unknown }).upgrade).toBeUndefined();

		await talk(port, "/");
		const upgrade = (
			seen!.adapter as { upgrade?: { socket: Duplex; head: Buffer } }
		).upgrade;
		expect(upgrade?.head).toBeInstanceOf(Buffer);
		expect(typeof upgrade?.socket.write).toBe("function");
		expect(from).toBe("127.0.0.1");
	} finally {
		server.closeAllConnections();
		server.close();
	}
});
