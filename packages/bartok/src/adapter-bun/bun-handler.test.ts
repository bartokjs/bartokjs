// The Bun adapter, on Bun: these tests run the server of `fixture.ts` with
// the `bun` that is on the PATH and talk to it over sockets. Without a
// `bun` they are skipped, since Vitest itself runs on Node here.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { connect } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const bunVersion = spawnSync("bun", ["--version"], { encoding: "utf8" });
const hasBun = bunVersion.status === 0;

describe.skipIf(!hasBun)("on Bun", () => {
	let child: ChildProcess;
	let port: number;
	let origin: string;

	beforeAll(async () => {
		child = spawn("bun", [new URL("fixture.ts", import.meta.url).pathname], {
			stdio: ["pipe", "pipe", "inherit"],
		});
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
	});

	afterAll(() => {
		child.stdin!.end();
		child.kill();
	});

	// One request as raw bytes on a connection of its own. Gives everything
	// that came back.
	function raw(request: string, closeAfter?: number): Promise<string> {
		return new Promise((resolve) => {
			const socket = connect(port, "127.0.0.1");
			let answer = "";
			socket.on("data", (chunk) => (answer += chunk.toString("latin1")));
			socket.on("close", () => resolve(answer));
			socket.on("error", () => resolve(answer));
			socket.write(Buffer.from(request, "latin1"));
			if (closeAfter !== undefined) {
				setTimeout(() => socket.destroy(), closeAfter);
			}
		});
	}

	const line = (
		method: string,
		target: string,
		headers = "Host: example.com\r\n",
	) =>
		raw(`${method} ${target} HTTP/1.1\r\n${headers}Connection: close\r\n\r\n`);

	const statusOf = (answer: string) => Number(answer.slice(9, 12));
	const bodyOf = (answer: string) =>
		answer.slice(answer.indexOf("\r\n\r\n") + 4);
	const jsonOf = (answer: string) =>
		JSON.parse(bodyOf(answer)) as Record<string, unknown>;

	// What the handlers logged and what was reported since the last call.
	async function seen() {
		const response = await fetch(`${origin}/log`);
		return (await response.json()) as { log: string[]; reported: string[] };
	}

	describe("a file", () => {
		const LETTERS = "abcdefghijklmnopqrstuvwxyz";

		test("is sent", async () => {
			const response = await fetch(`${origin}/file`);
			expect(response.status).toBe(200);
			expect(await response.text()).toBe(LETTERS);
			expect(response.headers.get("content-type")).toBe(
				"text/plain;charset=UTF-8",
			);
			expect(response.headers.get("content-length")).toBe("26");
			expect(response.headers.get("etag")).toMatch(/^W\/"1a-/);
		});

		test("a part of it", async () => {
			const response = await fetch(`${origin}/file`, {
				headers: { range: "bytes=2-5" },
			});
			expect(response.status).toBe(206);
			expect(await response.text()).toBe("cdef");
			expect(response.headers.get("content-range")).toBe("bytes 2-5/26");
			expect(response.headers.get("content-length")).toBe("4");
		});

		test("a copy that is still good gets a 304", async () => {
			const etag = (await fetch(`${origin}/file`)).headers.get("etag")!;
			const response = await fetch(`${origin}/file`, {
				headers: { "if-none-match": etag },
			});
			expect(response.status).toBe(304);
			expect(await response.text()).toBe("");
		});

		test("for a HEAD has its headers and is not sent", async () => {
			const answer = await line("HEAD", "/file");
			expect(statusOf(answer)).toBe(200);
			expect(answer).toMatch(/^content-length: 26\r$/im);
			expect(bodyOf(answer)).toBe("");
		});

		test("can be read by a hook", async () => {
			const response = await fetch(`${origin}/read/file`, {
				headers: { range: "bytes=0-2" },
			});
			expect(await response.text()).toBe("ABC");
		});
	});

	describe("responses", () => {
		test("a text response", async () => {
			const response = await fetch(`${origin}/hello`);

			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toBe(
				"text/plain;charset=UTF-8",
			);
			expect(await response.text()).toBe("Hello");
		});

		test("a JSON response with a status", async () => {
			const response = await fetch(`${origin}/json`);

			expect(response.status).toBe(201);
			expect(response.headers.get("content-type")).toBe("application/json");
			expect(await response.json()).toEqual({ hello: "world" });
		});

		test("a response without a body", async () => {
			const response = await fetch(`${origin}/empty`);

			expect(response.status).toBe(204);
			expect(await response.text()).toBe("");
		});

		test("a status that cannot have a body gets none, also for an empty text", async () => {
			const response = await fetch(`${origin}/no-content-with-body`);

			expect(response.status).toBe(204);
			expect(await response.text()).toBe("");
		});

		test("headers, and each cookie as a header of its own", async () => {
			const answer = await line("GET", "/headers");

			expect(answer).toMatch(/^x-powered-by: bartok\r$/im);
			expect(answer).toMatch(/^set-cookie: a=1\r$/im);
			expect(answer).toMatch(/^set-cookie: b=2\r$/im);
			expect(bodyOf(answer)).toBe("with headers");
		});

		test("bytes", async () => {
			const response = await fetch(`${origin}/bytes`);

			expect(await response.text()).toBe("bytes");
		});

		test("an async iterable as a body is streamed", async () => {
			const response = await fetch(`${origin}/stream`);

			expect(await response.text()).toBe("one two");
			expect((await seen()).log).toEqual([
				"stream started (GET)",
				"stream finished (GET)",
			]);
		});

		test("a web stream as a body", async () => {
			const response = await fetch(`${origin}/web-stream`);

			expect(await response.text()).toBe("from a web stream");
		});

		test("a Fetch Response is passed on as it is", async () => {
			const response = await fetch(`${origin}/fetch`);

			expect(response.status).toBe(202);
			expect(await response.text()).toBe("from fetch");
		});

		test("an error in a handler is the composer's 500", async () => {
			const response = await fetch(`${origin}/throw`);

			expect(response.status).toBe(500);
			expect(await response.text()).toBe("Internal Server Error");
		});

		test("a header that the platform refuses gives a bare 500 and is reported", async () => {
			await seen();
			const response = await fetch(`${origin}/bad-header`);

			expect(response.status).toBe(500);
			expect(await response.text()).toBe("");
			expect((await seen()).reported).toEqual([
				expect.stringContaining("x-bad"),
			]);
		});

		test("a path that no route has", async () => {
			const response = await fetch(`${origin}/nothing`);

			expect(response.status).toBe(404);
		});
	});

	describe("HEAD", () => {
		test("gets the headers of the GET and no body", async () => {
			const answer = await line("HEAD", "/hello");

			expect(statusOf(answer)).toBe(200);
			expect(answer).toMatch(/^content-length: 5\r$/im);
			expect(answer).toMatch(/^content-type: text\/plain;charset=UTF-8\r$/im);
			expect(bodyOf(answer)).toBe("");
		});

		test("a stream is not read for it", async () => {
			await seen();
			const answer = await line("HEAD", "/stream");

			expect(statusOf(answer)).toBe(200);
			expect(bodyOf(answer)).toBe("");
			expect((await seen()).log).toEqual([]);
		});
	});

	describe("the request", () => {
		test("has the parts of the request line and of the connection", async () => {
			const answer = await line(
				"GET",
				"/request/a?x=1&y=%zz",
				"Host: Example.com:8080\r\n",
			);

			expect(jsonOf(answer)).toEqual({
				method: "GET",
				path: "/request/a",
				queryString: "?x=1&y=%zz",
				scheme: "http",
				rawHost: "Example.com:8080",
				url: "http://example.com:8080/request/a?x=1&y=%zz",
				remoteAddress: expect.stringContaining("127.0.0.1"),
				adapter: "bun",
				aborted: false,
				bodyUsed: false,
			});
		});

		test.each([
			["dot segments", "/request/a/../b/./c", "/request/b/c"],
			["encoded dot segments", "/request/a/%2e%2E/b", "/request/b"],
			["a lower-case escape", "/request/caf%c3%a9", "/request/caf%C3%A9"],
			["an escape of a letter", "/request/%41%7e", "/request/A~"],
			["a bad escape", "/request/a%zz", "/request/a%25zz"],
			["a double slash", "/request/a//b", "/request/a//b"],
			[
				"raw bytes of UTF-8",
				`/request/caf${Buffer.from("é").toString("latin1")}`,
				"/request/caf%C3%A9",
			],
		])("the path is canonical: %s", async (_name, target, path) => {
			expect(jsonOf(await line("GET", target)).path).toBe(path);
		});

		test("a path that leaves the route by dot segments does not reach it", async () => {
			const answer = await line("GET", "/request/../hello");

			expect(bodyOf(answer)).toBe("Hello");
		});

		test("a fragment in the target is a 400", async () => {
			expect(statusOf(await line("GET", "/request/a#frag"))).toBe(400);
		});

		test("the scheme and the host that an absolute target claims are not used", async () => {
			const answer = await line("GET", "https://other.example/request/a");

			expect(jsonOf(answer)).toMatchObject({
				path: "/request/a",
				scheme: "http",
				rawHost: "example.com",
			});
		});

		test.each([
			["a path and a query", "evil/hello?"],
			["a query", "example.com?x=1"],
			["a scheme", "https://example.com"],
			["user information", "user:pass@example.com"],
			["two hosts", "a.example, b.example"],
			["nothing", ""],
		])(
			"a Host header with %s does not move the path, and gives no URL",
			async (_name, host) => {
				const answer = await line("GET", "/request/a?x=1", `Host: ${host}\r\n`);

				expect(jsonOf(answer)).toMatchObject({
					path: "/request/a",
					queryString: "?x=1",
					scheme: "http",
					rawHost: host,
					url: null,
				});
			},
		);

		test("headers that are forwarded are not believed", async () => {
			const answer = await line(
				"GET",
				"/request/a",
				"Host: example.com\r\nX-Forwarded-Proto: https\r\nX-Forwarded-Host: public.example\r\nX-Forwarded-For: 203.0.113.7\r\n",
			);

			expect(jsonOf(answer)).toMatchObject({
				scheme: "http",
				rawHost: "example.com",
				remoteAddress: expect.stringContaining("127.0.0.1"),
			});
		});

		test("a request line without a path is a 400", async () => {
			const answer = await raw(
				"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
			);

			expect(statusOf(answer)).toBe(400);
		});

		test("its adapter has Bun's server and Bun's request", async () => {
			const response = await fetch(`${origin}/adapter`);

			expect(await response.json()).toEqual({
				url: `${origin}/adapter`,
				protocol: "http",
				same: true,
			});
		});
	});

	describe("the body", () => {
		const post = (
			path: string,
			body: string,
			headers: Record<string, string> = {},
		) =>
			fetch(`${origin}${path}`, {
				method: "POST",
				headers: { "content-type": "application/json", ...headers },
				body,
			});

		test("is parsed as JSON by the parser", async () => {
			const response = await post("/echo", '{"a":[1,2]}');

			expect(await response.json()).toEqual({ got: { a: [1, 2] } });
		});

		test("as text", async () => {
			const response = await post("/text", "héllo");

			expect(await response.json()).toEqual({ length: 5, bodyUsed: true });
		});

		test("as bytes", async () => {
			const response = await post("/bytes", "héllo");

			expect(await response.json()).toEqual({ length: 6 });
		});

		test("as a stream of chunks", async () => {
			const response = await post("/chunks", "x".repeat(5000));

			expect(await response.json()).toEqual({ chunks: true, length: 5000 });
		});

		test("can be read once", async () => {
			const response = await post("/twice", "{}");

			expect(await response.text()).toBe("TypeError: Body already used");
		});

		test("goes with the web request, and is then used", async () => {
			const response = await post("/web-request", "raw body");

			expect(await response.json()).toEqual({
				body: "raw body",
				bodyUsed: true,
			});
		});

		test("a body over the limit that says its length is a 413", async () => {
			const response = await post("/small", JSON.stringify("x".repeat(40)));

			expect(response.status).toBe(413);
		});

		test("a body within the limit is read", async () => {
			const response = await post("/small", '"small"');

			expect(await response.json()).toEqual({ got: "small" });
		});

		test("a body in chunks over the limit is a 413", async () => {
			const body = JSON.stringify("x".repeat(40));
			const answer = await raw(
				`POST /small HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`,
			);

			expect(statusOf(answer)).toBe(413);
		});

		test("a body in chunks within the limit is read", async () => {
			const answer = await raw(
				`POST /small HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n"sma\r\n3\r\nll"\r\n0\r\n\r\n`,
			);

			expect(statusOf(answer)).toBe(200);
			expect(bodyOf(answer)).toContain('{"got":"small"}');
		});

		// The server of the fixture lets through 64 KiB, and the adapter is
		// told so.
		const chunkedPost = (path: string, body: string) =>
			raw(
				`POST ${path} HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`,
			);

		test("a body in chunks for a parser that takes what the server does is read", async () => {
			const body = JSON.stringify("x".repeat(20_000));
			const answer = await chunkedPost("/large", body);

			expect(statusOf(answer)).toBe(200);
			expect(bodyOf(answer)).toContain(`{"length":${body.length}}`);
		});

		test("a body in chunks over the server's limit is a 413, and no error is reported", async () => {
			await seen();
			const answer = await chunkedPost(
				"/large",
				JSON.stringify("x".repeat(100_000)),
			);
			await new Promise((resolve) => setTimeout(resolve, 30));

			expect(statusOf(answer)).toBe(413);
			expect((await seen()).reported).toEqual([]);
		});

		test("the read of such a body fails as one that is too large", async () => {
			await seen();
			const answer = await chunkedPost("/read", "x".repeat(100_000));
			await new Promise((resolve) => setTimeout(resolve, 30));

			// Bun has answered by itself: what the handler says is not sent.
			expect(statusOf(answer)).toBe(413);
			expect(await seen()).toEqual({
				log: ["read failed: RangeError: Max size exceeded"],
				reported: [],
			});
		});

		test("a body with a length over the server's limit does not reach the handler", async () => {
			await seen();
			const response = await post("/read", "x".repeat(100_000));

			expect(response.status).toBe(413);
			expect((await seen()).log).toEqual([]);
		});

		test("a length that hides a body in chunks does not get past the limit", async () => {
			const body = JSON.stringify("x".repeat(40));
			const answer = await raw(
				`POST /small HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`,
			);

			// Bun may refuse such a request itself. What must not happen is
			// that the 40 characters are read.
			expect([400, 413]).toContain(statusOf(answer));
		});
	});

	describe("a client that goes away", () => {
		test("aborts the signal and sets the flag", async () => {
			await seen();
			await raw("GET /slow HTTP/1.1\r\nHost: example.com\r\n\r\n", 30);
			await new Promise((resolve) => setTimeout(resolve, 300));

			expect((await seen()).log).toEqual([
				"slow: abort event",
				"slow: aborted = true, signal = true",
			]);
		});

		test("ends a stream that was being sent", async () => {
			await seen();
			await raw("GET /endless HTTP/1.1\r\nHost: example.com\r\n\r\n", 80);
			await new Promise((resolve) => setTimeout(resolve, 200));

			expect((await seen()).log).toEqual([
				expect.stringMatching(/^endless stream ended after \d+ chunks$/),
			]);
		});
	});

	describe("waitUntil() and reportError()", () => {
		test("a rejection and an error that is reported reach the adapter's option", async () => {
			await seen();
			const response = await fetch(`${origin}/wait-until`, { method: "POST" });
			await new Promise((resolve) => setTimeout(resolve, 20));

			expect(response.status).toBe(204);
			expect((await seen()).reported.sort()).toEqual([
				"Error: background work failed",
				"Error: reported by hand",
			]);
		});
	});
});
