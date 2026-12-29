// What the adapters for runtimes with the Fetch API are tested with, each
// on its runtime: these tests run a fixture with the runtime that is on the
// PATH and talk to it over sockets. Without the runtime they are skipped,
// since Vitest itself runs on Node here.
import { spawn, type ChildProcess } from "node:child_process";
import { connect } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { hasRuntime } from "../serve/fixture-runtime.ts";

export interface FetchAdapterSuite {
	/** The suite's title, and the `name` of the requests' `adapter`. */
	title: string;
	adapter: string;
	/** The command that runs the fixture, and its arguments. */
	command: string;
	args: string[];
	/**
	 * Requests that the platform rejects with a 400 of its own, before the
	 * adapter receives them. The tests of such a request then expect that
	 * 400. The request cannot change the path, because it never reaches the
	 * adapter.
	 */
	refuses?: readonly (
		| "an absolute target"
		| "an absolute target of another host"
		| "bytes above ASCII in the path"
		| "a Host header that is no host"
	)[];
	/**
	 * Status of the platform's rejection, when it is not a 400: for a server
	 * in front of the adapter that fails on such a request, as a local
	 * emulator's server can.
	 */
	refusesWith?: number;
	/**
	 * Parts of a request that the platform removes before the adapter
	 * receives it, where an adapter that received them would respond with a
	 * 400.
	 */
	takes?: readonly "a fragment in the target"[];
	/**
	 * For a server in front of the adapter that ends a failed body as it
	 * ends a complete body, and then closes the connection.
	 */
	endsABrokenBody?: boolean;
	/**
	 * For a platform that receives the complete response at once. A body
	 * that fails after its first chunk then gets a bare 500, as a body that
	 * fails before its first chunk does.
	 */
	buffersResponses?: boolean;
	/**
	 * Scheme of the requests, when it differs from the scheme of the
	 * connection to the fixture: for a platform that only accepts HTTPS.
	 */
	scheme?: "http" | "https";
	/**
	 * For a server that closes the connection of a `CONNECT` request without
	 * a response, as Node's server does without a listener for `connect`.
	 */
	dropsConnect?: boolean;
	/**
	 * For a platform that gives no address of the client with a request.
	 * The address is then `null`.
	 */
	noAddress?: boolean;
	/** For a platform without a `Request` of its own. */
	noRequestOfItsOwn?: boolean;
	/**
	 * For a platform without a file system. The tests of files and
	 * directories are skipped.
	 */
	noFiles?: boolean;
	/**
	 * For a platform that does not report when the client disconnects. The
	 * tests of disconnecting clients are skipped.
	 */
	noAbort?: boolean;
	/**
	 * For a server that keeps a connection open after the client requested
	 * to close it. A response is then complete when its headers say so
	 * (`Content-Length` or chunked encoding), and not when the connection
	 * closes.
	 */
	keepsConnections?: boolean;
	/** Tests of this adapter's own features. */
	more?(helpers: FetchAdapterHelpers): void;
}

export interface FetchAdapterHelpers {
	/** Returns the server's origin, once the server has started. */
	origin(): string;
	/**
	 * Sends one request as raw bytes on a new connection, and returns
	 * everything that the server sent back.
	 */
	raw(request: string, closeAfter?: number): Promise<string>;
	post(
		path: string,
		body: string,
		headers?: Record<string, string>,
	): Promise<Response>;
	chunkedPost(path: string, body: string): Promise<string>;
	statusOf(answer: string): number;
	bodyOf(answer: string): string;
	/**
	 * Returns the lines that the handlers logged and the errors that were
	 * reported since the last call.
	 */
	seen(): Promise<{ log: string[]; reported: string[] }>;
}

// Whether an answer is whole by what its headers say: for a server that
// does not close the connection behind it.
function isWhole(answer: string, toHead: boolean): boolean {
	const end = answer.indexOf("\r\n\r\n");
	if (end === -1) return false;

	const status = Number(answer.slice(9, 12));
	if (toHead || status === 204 || status === 304) return true;

	const head = answer.slice(0, end).toLowerCase();
	if (/^transfer-encoding:.*chunked/m.test(head)) {
		return answer.endsWith("0\r\n\r\n");
	}

	const length = /^content-length: *(\d+)/m.exec(head);
	return length !== null && answer.length - end - 4 >= Number(length[1]);
}

// What a body in chunks says, as far as it came. The answers here are read
// as Latin-1, so a character is a byte.
function unchunked(body: string): string {
	let all = "";
	let at = 0;
	for (;;) {
		const lineEnd = body.indexOf("\r\n", at);
		if (lineEnd === -1) return all;

		const size = parseInt(body.slice(at, lineEnd), 16);
		if (!(size > 0)) return all;

		all += body.slice(lineEnd + 2, lineEnd + 2 + size);
		at = lineEnd + 2 + size + 2;
	}
}

export function describeFetchAdapter(suite: FetchAdapterSuite): void {
	describe.skipIf(!hasRuntime(suite.command))(suite.title, () => {
		runSuite(suite);
	});
}

function runSuite(suite: FetchAdapterSuite): void {
	let child: ChildProcess;
	let port: number;
	let origin: string;

	beforeAll(async () => {
		child = spawn(suite.command, suite.args, {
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
			socket.on("data", (chunk) => {
				answer += chunk.toString("latin1");
				if (
					suite.keepsConnections &&
					closeAfter === undefined &&
					isWhole(answer, request.startsWith("HEAD "))
				) {
					socket.destroy();
				}
			});
			socket.on("close", () => resolve(answer));
			socket.on("error", () => resolve(answer));
			// The time counts from when the request has gone out, and not
			// from before there is a connection.
			socket.write(Buffer.from(request, "latin1"), () => {
				if (closeAfter !== undefined) {
					setTimeout(() => socket.destroy(), closeAfter);
				}
			});
		});
	}

	const line = (
		method: string,
		target: string,
		headers = "Host: example.com\r\n",
	) =>
		raw(`${method} ${target} HTTP/1.1\r\n${headers}Connection: close\r\n\r\n`);

	const refuses = (what: NonNullable<FetchAdapterSuite["refuses"]>[number]) =>
		suite.refuses?.includes(what) ?? false;
	const refusal = suite.refusesWith ?? 400;
	const scheme = suite.scheme ?? "http";
	// The origin as a request says it, which has the scheme above.
	const said = () => origin.replace("http", scheme);

	const statusOf = (answer: string) => Number(answer.slice(9, 12));
	// The body of an answer, put together when it came in chunks.
	const bodyOf = (answer: string) => {
		const end = answer.indexOf("\r\n\r\n");
		const body = answer.slice(end + 4);
		return /^transfer-encoding:.*chunked/im.test(answer.slice(0, end))
			? unchunked(body)
			: body;
	};
	const jsonOf = (answer: string) =>
		JSON.parse(bodyOf(answer)) as Record<string, unknown>;

	// What the handlers logged and what was reported since the last call.
	async function seen() {
		const response = await fetch(`${origin}/log`);
		return (await response.json()) as { log: string[]; reported: string[] };
	}

	// What the app has logged, once `enough` says that it is all there: the
	// app is asked until then (for three seconds at most), and not once
	// after some time, which a busy machine may need more of.
	async function seenWhen(
		enough: (all: { log: string[]; reported: string[] }) => boolean,
	) {
		const all = { log: [] as string[], reported: [] as string[] };
		for (let asked = 0; asked < 300; asked++) {
			const more = await seen();
			all.log.push(...more.log);
			all.reported.push(...more.reported);
			if (enough(all)) break;
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		return all;
	}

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

	const chunkedPost = (path: string, body: string) =>
		raw(
			`POST ${path} HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`,
		);

	describe.skipIf(suite.noFiles)("a file", () => {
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

	describe.skipIf(suite.noFiles).each(["/site", "/site-prescan"])(
		"a directory of files, at %s",
		(at) => {
			// The size of the large file that the fixture writes.
			const LARGE_FILE = 300 * 1024 + 7;

			const get = (path: string, init?: RequestInit) =>
				fetch(origin + at + path, { redirect: "manual", ...init });

			test("a file is sent with its type and its size", async () => {
				const response = await get("/css/site.css");
				expect(response.status).toBe(200);
				expect(response.headers.get("content-type")).toBe(
					"text/css;charset=UTF-8",
				);
				expect(response.headers.get("content-length")).toBe("18");
				expect(await response.text()).toBe("body { margin: 0 }");
			});

			test("a name that is encoded in the path", async () => {
				const response = await get("/a%20b.txt");
				expect(response.status).toBe(200);
				expect(await response.text()).toBe("with a space");
			});

			test("a large file comes whole", async () => {
				const response = await get("/large.bin");
				expect(response.status).toBe(200);
				const bytes = new Uint8Array(await response.arrayBuffer());
				expect(bytes).toHaveLength(LARGE_FILE);
				expect(bytes.every((byte, i) => byte === i % 251)).toBe(true);
			});

			test("a part of a large file", async () => {
				const response = await get("/large.bin", {
					headers: { range: "bytes=250-253" },
				});
				expect(response.status).toBe(206);
				expect(response.headers.get("content-range")).toBe(
					`bytes 250-253/${LARGE_FILE}`,
				);
				expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
					250, 0, 1, 2,
				]);
			});

			test("a HEAD has the headers and no body", async () => {
				const answer = await line("HEAD", `${at}/large.bin`);
				expect(statusOf(answer)).toBe(200);
				expect(answer).toMatch(
					new RegExp(`^content-length: ${LARGE_FILE}\\r$`, "im"),
				);
				expect(bodyOf(answer)).toBe("");
			});

			test("a copy that is still good gets a 304", async () => {
				const etag = (await get("/index.html")).headers.get("etag")!;
				expect(etag).toBeTruthy();
				const response = await get("/index.html", {
					headers: { "if-none-match": etag },
				});
				expect(response.status).toBe(304);
				expect(await response.text()).toBe("");
			});

			test("the directory sends its index file, and is redirected to its path with a slash", async () => {
				const response = await get("/");
				expect(response.status).toBe(200);
				expect(response.headers.get("content-type")).toBe(
					"text/html;charset=UTF-8",
				);
				expect(await response.text()).toBe("<h1>Home</h1>");

				const redirected = await get("");
				expect(redirected.status).toBe(301);
				expect(redirected.headers.get("location")).toBe(`${at}/`);
				await redirected.arrayBuffer();
			});

			test("what is not there, a directory without an index, and a name with a dot at its start are not found", async () => {
				for (const path of ["/nothing.txt", "/empty/", "/.env", "/css"]) {
					const response = await get(path);
					expect([path, response.status]).toEqual([path, 404]);
					await response.arrayBuffer();
				}
			});

			test("a path cannot leave the directory", async () => {
				// The dots are resolved before the route is looked for, so this
				// is the file of another route, or none.
				expect(statusOf(await line("GET", `${at}/../file`))).toBe(200);
				expect(statusOf(await line("GET", `${at}/../../etc/passwd`))).toBe(404);
				for (const path of [
					"/css%2Fsite.css",
					"/..%2Ffile",
					"/css%5Csite.css",
				]) {
					expect([path, statusOf(await line("GET", at + path))]).toEqual([
						path,
						404,
					]);
				}
			});
		},
	);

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

		test("a body that the app compressed is not compressed again", async () => {
			const response = await fetch(`${origin}/compressed`);

			expect(response.headers.get("content-encoding")).toBe("gzip");
			// `fetch` decodes it once.
			expect(await response.text()).toBe("compressed by the app");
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

		test("a body that fails before its first chunk is a bare 500, and is reported", async () => {
			await seen();
			const answer = await line("GET", "/fails-first");

			expect(statusOf(answer)).toBe(500);
			expect(bodyOf(answer)).toBe("");
			// Nothing of the response that was to be.
			expect(answer.toLowerCase()).not.toContain("x-ok");
			expect((await seen()).reported).toEqual([
				"Error: failed before the first chunk",
			]);
		});

		test("a body that fails after its first chunk breaks the connection, and is reported", async () => {
			await seen();

			if (suite.buffersResponses) {
				const answer = await line("GET", "/fails-later");

				expect(statusOf(answer)).toBe(500);
				expect(answer.toLowerCase()).not.toContain("x-ok");
				expect((await seen()).reported).toEqual([
					"Error: failed after the first chunk",
				]);
				return;
			}

			const answer = await raw(
				"GET /fails-later HTTP/1.1\r\nHost: example.com\r\n\r\n",
			);

			// The status was sent, and the body is not ended as one that is
			// whole would be.
			expect(statusOf(answer)).toBe(201);
			expect(answer).toContain("the first chunk");
			if (!suite.endsABrokenBody) {
				expect(answer.endsWith("0\r\n\r\n")).toBe(false);
			}
			expect(
				(await seenWhen(({ reported }) => reported.length >= 1)).reported,
			).toEqual(["Error: failed after the first chunk"]);
		});

		test("a Fetch Response is passed on as it is", async () => {
			const response = await fetch(`${origin}/fetch`);

			expect(response.status).toBe(202);
			expect(await response.text()).toBe("from fetch");
		});

		test("an error in a handler is the composer's 500", async () => {
			const response = await fetch(`${origin}/throw`);

			expect(response.status).toBe(500);
			expect(await response.text()).toBe("");
			expect(response.headers.get("content-type")).toBeNull();
		});

		test("a header that the platform refuses gives a bare 500 and is reported", async () => {
			await seen();
			const response = await fetch(`${origin}/bad-header`);

			expect(response.status).toBe(500);
			expect(await response.text()).toBe("");
			// In the words of the platform.
			expect((await seen()).reported).toHaveLength(1);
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
				scheme,
				rawHost: "Example.com:8080",
				url: `${scheme}://example.com:8080/request/a?x=1&y=%zz`,
				remoteAddress: suite.noAddress ? null : "127.0.0.1",
				adapter: suite.adapter,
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
		])("the path is canonical: %s", async (name, target, path) => {
			const answer = await line("GET", target);

			if (
				name === "raw bytes of UTF-8" &&
				refuses("bytes above ASCII in the path")
			) {
				expect(statusOf(answer)).toBe(400);
				return;
			}

			expect(jsonOf(answer).path).toBe(path);
		});

		test("a path that leaves the route by dot segments does not reach it", async () => {
			const answer = await line("GET", "/request/../hello");

			expect(bodyOf(answer)).toBe("Hello");
		});

		test("a fragment in the target is a 400", async () => {
			const answer = await line("GET", "/request/a#frag");

			if (suite.takes?.includes("a fragment in the target")) {
				expect(jsonOf(answer)).toMatchObject({ path: "/request/a" });
				return;
			}

			expect(statusOf(answer)).toBe(400);
		});

		test("the scheme and the host that an absolute target claims are not used", async () => {
			const answer = await line("GET", "https://other.example/request/a");

			if (
				refuses("an absolute target") ||
				refuses("an absolute target of another host")
			) {
				expect(statusOf(answer)).toBe(refusal);
				return;
			}

			expect(jsonOf(answer)).toMatchObject({
				path: "/request/a",
				scheme,
				rawHost: "example.com",
			});
		});

		// The URL of such a request is what an ordinary one has on a server
		// of the other scheme.
		test("an absolute target with the host of the request does not choose the scheme", async () => {
			const answer = await line("GET", "https://example.com/request/a");

			if (refuses("an absolute target")) {
				expect(statusOf(answer)).toBe(refusal);
				return;
			}

			expect(jsonOf(answer)).toMatchObject({
				path: "/request/a",
				scheme,
				rawHost: "example.com",
			});

			// And it leaves nothing behind for the requests after it.
			expect(
				jsonOf(
					await line(
						"GET",
						refuses("an absolute target of another host")
							? "/request/a"
							: "http://other.example/request/a",
					),
				),
			).toMatchObject({ scheme });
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

				if (refuses("a Host header that is no host")) {
					expect([400, refusal]).toContain(statusOf(answer));
					return;
				}

				expect(jsonOf(answer)).toMatchObject({
					path: "/request/a",
					queryString: "?x=1",
					scheme,
					rawHost: host,
					url: null,
				});
			},
		);

		// A runtime may read such a header in one way for its URL and in
		// another as a header. Each adapter says what it answers; here, that
		// it is not what the route of the header's path answers.
		test.each([
			["before a slash", "\xc3\xa9/hello?"],
			["after a slash", "evil/hello?\xc3\xa9"],
			["that is a space", "example.com\xc2\xa0/hello?"],
			["that is no UTF-8", "\xe9/hello?"],
		])(
			"a Host header with a byte above ASCII %s does not move the path",
			async (_name, host) => {
				const answer = await line("GET", "/request/a?x=1", `Host: ${host}\r\n`);

				if (statusOf(answer) !== 400 && statusOf(answer) !== refusal) {
					expect(jsonOf(answer)).toMatchObject({
						path: "/request/a",
						queryString: "?x=1",
						url: null,
					});
				}
			},
		);

		test("headers that are forwarded are not believed", async () => {
			const answer = await line(
				"GET",
				"/request/a",
				"Host: example.com\r\nX-Forwarded-Proto: https\r\nX-Forwarded-Host: public.example\r\nX-Forwarded-For: 203.0.113.7\r\n",
			);

			expect(jsonOf(answer)).toMatchObject({
				scheme,
				rawHost: "example.com",
				remoteAddress: suite.noAddress ? null : "127.0.0.1",
			});
		});

		test("a request line without a path is a 400", async () => {
			const answer = await raw(
				"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
			);

			if (suite.dropsConnect) expect(answer).toBe("");
			else expect([400, refusal]).toContain(statusOf(answer));
		});
	});

	describe("the body", () => {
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

		test("is given as text and as bytes by the parsers", async () => {
			const asText = await post("/parsed-text", "héllo");
			expect(await asText.json()).toEqual({ got: "héllo" });

			const asBytes = await post("/parsed-bytes", "hé");
			expect(await asBytes.json()).toEqual({ got: [0x68, 0xc3, 0xa9] });
		});

		test("a byte order mark is left out of a text, and not of bytes", async () => {
			const asText = await post("/parsed-text", "\ufeffhi");
			expect(await asText.json()).toEqual({ got: "hi" });

			const asJson = await post("/echo", '\ufeff{"a":1}');
			expect(await asJson.json()).toEqual({ got: { a: 1 } });

			const asBytes = await post("/parsed-bytes", "\ufeffhi");
			expect(await asBytes.json()).toEqual({
				got: [0xef, 0xbb, 0xbf, 0x68, 0x69],
			});

			// A body without a length, which is read in another way. The mark
			// is written as its three bytes.
			const chunked = await raw(
				"POST /parsed-text HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n5\r\n\xef\xbb\xbfhi\r\n0\r\n\r\n",
			);
			expect(jsonOf(chunked)).toEqual({ got: "hi" });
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

		test("a body in chunks for a parser that takes what the server does is read", async () => {
			const body = JSON.stringify("x".repeat(20_000));
			const answer = await chunkedPost("/large", body);

			expect(statusOf(answer)).toBe(200);
			expect(bodyOf(answer)).toContain(`{"length":${body.length}}`);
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

	describe("a Fetch response whose headers cannot be changed", () => {
		test("is one that a hook can set a header of: a redirect", async () => {
			const response = await fetch(`${origin}/unchangeable/redirect`, {
				redirect: "manual",
			});

			expect(response.status).toBe(302);
			expect(response.headers.get("location")).toBe("https://example.com/");
			expect(response.headers.get("x-hooked")).toBe("yes");
		});

		test("and what `fetch()` gave, with its body", async () => {
			const response = await fetch(`${origin}/unchangeable/fetched`);

			expect(response.status).toBe(200);
			expect(response.headers.get("x-hooked")).toBe("yes");
			expect(await response.text()).toBe("fetched");
		});
	});

	describe("negotiate()", () => {
		const asking = (accept: string) =>
			fetch(`${origin}/negotiated`, {
				headers: { accept },
				redirect: "manual",
			});

		test("answers with what the client would rather have, and says Vary", async () => {
			const asJson = await asking("text/html;q=0.5, application/json");
			expect(asJson.headers.get("content-type")).toContain("application/json");
			expect(asJson.headers.get("vary")).toBe("Accept");
			expect(await asJson.json()).toEqual({ hi: true });

			const asHtml = await asking("text/html, */*;q=0.1");
			expect(asHtml.headers.get("vary")).toBe("Accept");
			expect(await asHtml.text()).toBe("<p>hi</p>");
		});

		test("a 406 for a client that takes none, with the Vary", async () => {
			const response = await asking("image/png");
			await response.arrayBuffer();

			expect(response.status).toBe(406);
			expect(response.headers.get("vary")).toBe("Accept");
		});

		test("a Fetch response whose headers cannot be changed has it too", async () => {
			const response = await asking("text/uri-list");
			await response.arrayBuffer();

			expect(response.status).toBe(302);
			expect(response.headers.get("location")).toBe("https://example.com/");
			expect(response.headers.get("vary")).toBe("Accept");
		});
	});

	describe("a handler of the Fetch API that is mounted", () => {
		test("is given the request without the prefix", async () => {
			const response = await fetch(`${origin}/mounted/a/b?x=1`, {
				headers: { "x-test": "yes" },
			});

			expect(await response.json()).toEqual({
				method: "GET",
				url: `${said()}/a/b?x=1`,
				header: "yes",
				body: null,
			});
		});

		test("reads the body of a request that was made for it", async () => {
			const response = await post("/mounted/a", "the body");

			expect(await response.json()).toMatchObject({
				method: "POST",
				url: `${said()}/a`,
				body: "the body",
			});
		});

		test("reads a body in chunks", async () => {
			const answer = await chunkedPost("/mounted/a", "the body");

			expect(statusOf(answer)).toBe(200);
			expect(bodyOf(answer)).toContain('"body":"the body"');
		});

		test("that keeps the prefix is given the body too", async () => {
			const response = await post("/mounted-whole/a", "the body");

			expect(await response.json()).toMatchObject({
				url: `${said()}/mounted-whole/a`,
				body: "the body",
			});
		});

		test("is given the path that the request was routed by", async () => {
			const answer = await line("GET", "/mounted/x/../users/%2e%2e/admin/%7e");

			expect(jsonOf(answer).url).toBe(`${scheme}://example.com/admin/~`);
		});

		test("is not asked when the Host header is no host", async () => {
			const answer = await line("GET", "/mounted/a", "Host: evil/admin?\r\n");

			expect([400, refusal]).toContain(statusOf(answer));
		});

		test.skipIf(suite.noRequestOfItsOwn)(
			"the platform's own request is given when its URL is the one",
			async () => {
				const response = await fetch(`${origin}/own-request`);

				expect(await response.json()).toEqual({
					withItsPath: true,
					withAnother: false,
				});
			},
		);
	});

	describe.skipIf(suite.noAbort)("a client that goes away", () => {
		test("aborts the signal and sets the flag", async () => {
			await seen();
			await raw("GET /slow HTTP/1.1\r\nHost: example.com\r\n\r\n", 30);

			expect((await seenWhen(({ log }) => log.length >= 2)).log).toEqual([
				"slow: abort event",
				"slow: aborted = true, signal = true",
			]);
		});

		test("sets the flag for a handler that did not look before", async () => {
			await seen();
			await raw(
				"GET /slow-unwatched HTTP/1.1\r\nHost: example.com\r\n\r\n",
				30,
			);

			expect((await seenWhen(({ log }) => log.length >= 1)).log).toEqual([
				"unwatched: aborted = true",
			]);
		});

		// A body that says 100 bytes and has 5 of them when the client
		// leaves.
		const partOf = (path: string, headers = "Content-Length: 100\r\n") =>
			`POST ${path} HTTP/1.1\r\nHost: example.com\r\nContent-Type: application/json\r\n${headers}\r\n`;

		test.each([
			["text()", partOf("/leaving/text") + '{"a":'],
			["bytes()", partOf("/leaving/bytes") + '{"a":'],
			["a body parser", partOf("/leaving/json") + '{"a":'],
			["the stream", partOf("/leaving/chunks") + '{"a":'],
			[
				"the stream of a body in chunks",
				partOf("/leaving/chunks", "Transfer-Encoding: chunked\r\n") +
					'5\r\n{"a":\r\n',
			],
		])(
			"while %s reads the body: a RequestAbortedError, a 499, and nothing reported",
			async (_name, request) => {
				await seen();
				await raw(request, 30);

				expect(await seenWhen(({ log }) => log.length >= 2)).toEqual({
					log: ["leaving: RequestAbortedError", "leaving: status 499"],
					reported: [],
				});
			},
		);

		test.each([
			["the reason of the request's signal", "/leaving/signal", "AbortError"],
			[
				"an error with that reason as its cause",
				"/leaving/signal-cause",
				"Error",
			],
		])(
			"work that throws %s: a 499, and nothing reported",
			async (_name, path, error) => {
				await seen();
				await raw(`GET ${path} HTTP/1.1\r\nHost: example.com\r\n\r\n`, 30);

				expect(await seenWhen(({ log }) => log.length >= 2)).toEqual({
					log: [`leaving: ${error}`, "leaving: status 499"],
					reported: [],
				});
			},
		);

		test("another error after the client left is a 500, and is reported", async () => {
			await seen();
			await raw("GET /leaving/bug HTTP/1.1\r\nHost: example.com\r\n\r\n", 30);

			expect(await seenWhen(({ log }) => log.length >= 3)).toEqual({
				log: [
					"leaving: Error",
					"leaving: reported Error: a bug, after the client left",
					"leaving: status 500",
				],
				reported: [],
			});
		});

		test("ends a stream that was being sent", async () => {
			await seen();
			await raw("GET /endless HTTP/1.1\r\nHost: example.com\r\n\r\n", 80);

			expect((await seenWhen(({ log }) => log.length >= 1)).log).toEqual([
				expect.stringMatching(/^endless stream ended after \d+ chunks$/),
			]);
		});

		test("what a stream throws when it is told to stop is reported", async () => {
			await seen();
			await raw(
				"GET /endless-failing HTTP/1.1\r\nHost: example.com\r\n\r\n",
				80,
			);

			expect(
				(await seenWhen(({ reported }) => reported.length >= 1)).reported,
			).toEqual(["Error: failed while stopping"]);
		});
	});

	describe("waitUntil() and reportError()", () => {
		test("a rejection and an error that is reported reach the adapter's option", async () => {
			await seen();
			const response = await fetch(`${origin}/wait-until`, { method: "POST" });

			expect(response.status).toBe(204);
			expect(
				(
					await seenWhen(({ reported }) => reported.length >= 2)
				).reported.sort(),
			).toEqual(["Error: background work failed", "Error: reported by hand"]);
		});
	});

	describe("a request that is sent into the app from inside it", () => {
		test("is a request of the same adapter, from the same client", async () => {
			const direct = (await (await fetch(`${origin}/inner`)).json()) as Record<
				string,
				unknown
			>;
			const response = await fetch(`${origin}/outer`, {
				headers: { cookie: "a=1" },
			});

			expect(response.status).toBe(200);
			expect(direct).toMatchObject({ adapter: suite.adapter, inside: false });
			expect(await response.json()).toEqual({
				...direct,
				queryString: "?x=1",
				inside: true,
				cookie: null,
			});
		});

		test("with `selfFetch()` it has the reader's cookies", async () => {
			const response = await fetch(`${origin}/outer-fetch`, {
				headers: { cookie: "a=1" },
			});

			expect(await response.json()).toMatchObject({
				path: "/inner",
				inside: true,
				cookie: "a=1",
			});
		});

		test("its work and its errors reach the adapter's option", async () => {
			await seen();
			const response = await fetch(`${origin}/outer-wait-until`, {
				method: "POST",
			});

			expect(response.status).toBe(204);
			expect(
				(
					await seenWhen(({ reported }) => reported.length >= 2)
				).reported.sort(),
			).toEqual(["Error: background work failed", "Error: reported by hand"]);
		});
	});

	suite.more?.({
		origin: () => origin,
		raw,
		post,
		chunkedPost,
		statusOf,
		bodyOf,
		seen,
	});
}
