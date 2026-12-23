// What only the `serve()` of this package is checked with, by its fixture
// (`fixture-serve.ts`).
import assert from "node:assert/strict";
import { connect } from "node:net";
import { bartok, text } from "bartokjs";
import type { ServeFn } from "bartokjs/server-base";
import {
	gate,
	originOf,
	QUIET,
	sleep,
	within,
	type Check,
} from "../../bartokjs/src/serve/fixture-main.ts";
import { serve } from "./serve.ts";

// The checks give what every server takes, and none of what this one has
// for itself.
export const serveFn = serve as ServeFn;

export const own: Record<string, Check> = {
	"refuses http2 and ipv6Only": async () => {
		assert.throws(() => serveFn(hello, { ...QUIET, http2: true }), /HTTP\/2/);
		assert.throws(
			() => serveFn(hello, { ...QUIET, ipv6Only: true }),
			/ipv6Only/,
		);
	},

	"throws for a tls that the library cannot use": async () => {
		assert.throws(
			() =>
				serve(hello, {
					...QUIET,
					tls: {
						key_file_name: "/nowhere/key.pem",
						cert_file_name: "/nowhere/cert.pem",
					},
				}),
			/tls option/,
		);
	},

	"has the app of the library, which takes routes of the program's own":
		async () => {
			const server = serve(hello, QUIET);
			server.app.get("/own", (res) => {
				res.end("its own");
			});
			await server.ready;

			const origin = originOf(server);
			assert.equal(await (await fetch(`${origin}/own`)).text(), "its own");
			assert.equal(await (await fetch(`${origin}/hello`)).text(), "Hello");
			await within(server.close(), 2000, "close()");
		},

	"a port is shared with reusePort, where the library can": async () => {
		// The library shares a port on Linux alone, and only one that is
		// named: with 0 each server gets a port of its own.
		if (process.platform !== "linux") return;

		const free = serve(hello, QUIET);
		await free.ready;
		const port = free.address!.port;
		await within(free.close(), 2000, "close()");

		const first = serve(hello, { ...QUIET, port, reusePort: true });
		await first.ready;
		const second = serve(hello, { ...QUIET, port, reusePort: true });
		await second.ready;
		assert.equal(second.address!.port, port);

		await within(second.close(), 2000, "close()");
		await within(first.close(), 2000, "close()");
	},

	"close() waits for a large body that a client is slow to take": async () => {
		const size = 20 * 1024 * 1024;
		const large = "a".repeat(size);
		const bytes = new Uint8Array(size).fill(98);
		const app = bartok()
			.get("/string", () => text(large))
			.get("/bytes", () => new Response(bytes))
			.get("/later", async () => {
				await sleep(10);
				return text(large);
			});

		for (const path of ["/string", "/bytes", "/later"]) {
			const server = serve(app, QUIET);
			await server.ready;

			// A client that asks and does not read for a while: the body is
			// larger than what waits between the two.
			let received = 0;
			const ended = gate();
			const socket = connect(server.address!.port, "127.0.0.1");
			socket.pause();
			socket.on("data", (chunk) => (received += chunk.length));
			socket.on("close", () => ended.open());
			socket.on("error", () => {});
			socket.write(`GET ${path} HTTP/1.1\r\nHost: example.com\r\n\r\n`);
			await sleep(150);

			let closed = false;
			const closing = server.close().then(() => (closed = true));
			await sleep(100);
			// On Windows the server has closed by then: the system seems to
			// take a write of any size at once. What is left to check there
			// is that the client gets the whole body.
			if (process.platform !== "win32") {
				assert.equal(closed, false, `${path}: closed with the body under way`);
			}

			socket.resume();
			await within(closing, 5000, `${path}: close()`);
			await within(ended.promise, 2000, `${path}: the end of the connection`);
			assert.ok(received > size, `${path}: ${received} of ${size} bytes came`);
		}
	},

	"close() does not wait for a connection that is kept alive after a large body":
		async () => {
			const large = "a".repeat(1024 * 1024);
			const server = serve(
				bartok().get("/large", () => text(large)),
				QUIET,
			);
			await server.ready;

			const response = await fetch(`${originOf(server)}/large`);
			assert.equal((await response.text()).length, large.length);
			await within(server.close(), 2000, "close()");
		},

	"a client that leaves in the middle of a large body does not keep the server":
		async () => {
			const large = "a".repeat(20 * 1024 * 1024);
			const server = serve(
				bartok().get("/large", () => text(large)),
				QUIET,
			);
			await server.ready;

			const socket = connect(server.address!.port, "127.0.0.1");
			socket.on("error", () => {});
			socket.pause();
			socket.write("GET /large HTTP/1.1\r\nHost: example.com\r\n\r\n");
			await sleep(100);
			socket.destroy();
			await sleep(50);

			await within(server.close(), 2000, "close()");
		},
};

const hello = bartok().get("/hello", () => text("Hello"));

/** The names of the checks, for the tests to have one test for each. */
export const OWN_CHECKS = Object.keys(own);
