// What the testbed's app is asked on every platform, with `fetch` and a
// `WebSocket` alone: the tests come the way a client does, so they are as good for what is
// deployed as for what runs here.
//
// Most of them were the tests of Hattip's testbed.
import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { createClient } from "bartokjs/client";
import { describe, expect, test } from "vitest";
import type { app } from "./app.ts";
import type { Target } from "./launch.ts";
import type { Lacking, Platform } from "./platforms.ts";

const MEBIBYTE = 1024 * 1024;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A content type as it is compared: a proxy may write the same one in
// another way.
const typeOf = (response: Response) =>
	response.headers.get("content-type")?.toLowerCase().replaceAll(" ", "") ??
	null;

// The bytes that the app sends for a large body.
const pattern = (size: number) =>
	Uint8Array.from({ length: size }, (_, i) => i % 251);

// The events of a stream of server-sent events.
function eventsOf(body: string) {
	return body
		.split("\n\n")
		.map((frame) => frame.split("\n").filter((line) => !line.startsWith(":")))
		.filter((lines) => lines.some(Boolean))
		.map((lines) => {
			const event: { event: string; data: string; id?: string } = {
				event: "message",
				data: "",
			};
			const data: string[] = [];

			for (const line of lines) {
				const colon = line.indexOf(":");
				const field = line.slice(0, colon);
				const value = line.slice(colon + 1).replace(/^ /, "");
				if (field === "data") data.push(value);
				else if (field === "event") event.event = value;
				else if (field === "id") event.id = value;
			}

			event.data = data.join("\n");
			return event;
		});
}

function form(): FormData {
	const data = new FormData();
	data.append(
		"file",
		new File([FILE], "hello.txt", { type: "application/vnd.bartok.custom" }),
	);
	data.append("text", "Hello world! 😊");
	return data;
}

const FILE = Uint8Array.from({ length: 300 }, (_, i) => i & 0xff);

export function describeTestbed(
	platform: Platform,
	target: () => Target,
): void {
	const lacks = (what: Lacking) => platform.lacks?.includes(what) ?? false;

	// A test of what the platform is known to lack is expected to fail.
	const having = (...needed: Lacking[]): typeof test => {
		const lacking = needed.filter(lacks);
		if (lacking.length === 0) return test;

		return ((name: string, run: () => Promise<void>) => {
			test.fails(`${name} (expected to fail: no ${lacking.join(", ")})`, run);
		}) as typeof test;
	};

	const ask = (path: string, init?: RequestInit) =>
		target().fetch(target().origin + path, init);

	const post = (
		path: string,
		body: RequestInit["body"],
		headers?: RequestInit["headers"],
	) => ask(path, { method: "POST", body, headers });

	// Over HTTPS `fetch` speaks HTTP/2 where the server does (Node's does
	// since Node 26), and a status has no words beside it there.
	const wordless = () => target().origin.startsWith("https:");

	// A name that no run before this one has used, for what a server that
	// goes on running keeps.
	const fresh = () => crypto.randomUUID();

	describe("the request", () => {
		test("says which adapter it came through", async () => {
			const response = await ask("/platform");

			expect(response.status).toBe(200);
			expect(await response.text()).toBe(`Platform: ${platform.adapter}`);
		});

		// Without this, the tests of a site that was not deployed again pass
		// and fail for what was deployed before.
		test("is the build that was made last here", async (context) => {
			const response = await ask("/build");
			if (response.status === 404) {
				context.skip("it was deployed before a build said which one it is");
				return;
			}

			const build = (await response.json()) as {
				target: string;
				at: string;
			} | null;

			// Not built to be deployed: started here, or by hand.
			if (!build) return;
			expect(build.target).toBe(platform.build);

			const last = new URL(
				`../../deploy/dist/${build.target}.json`,
				import.meta.url,
			);
			if (existsSync(last)) {
				expect(build).toEqual(JSON.parse(readFileSync(last, "utf8")));
			}
		});

		test("can ask the app from inside it, as the reader", async () => {
			const response = await ask("/inside", { headers: { cookie: "a=1" } });

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				platform: `Platform: ${platform.adapter}`,
				cookie: "a=1",
			});
		});

		test("has the URL that the client asked for", async () => {
			const response = await ask("/ip-and-url");
			const { url } = (await response.json()) as { url: string };

			// The scheme is the platform's where it takes one alone.
			const origin = platform.scheme
				? target().origin.replace(/^http:/, `${platform.scheme}:`)
				: target().origin;
			expect(url).toBe(`${origin}/ip-and-url`);
		});

		having("a scheme of its own")(
			"has the scheme that it came by, whatever the client's headers say",
			async () => {
				const plain = (await (await ask("/request/a")).json()) as {
					scheme: string;
				};
				const other = plain.scheme === "https" ? "http" : "https";

				const response = await ask("/request/a", {
					headers: {
						"x-forwarded-proto": other,
						forwarded: `proto=${other}`,
					},
				});

				expect(await response.json()).toMatchObject({ scheme: plain.scheme });
			},
		);

		test("has the host that it came by, whatever the client's headers say", async () => {
			const plain = (await (await ask("/request/a")).json()) as {
				rawHost: string;
			};

			const response = await ask("/request/a", {
				headers: {
					"x-forwarded-host": "elsewhere.example",
					forwarded: "host=elsewhere.example",
				},
			});

			expect(await response.json()).toMatchObject({ rawHost: plain.rawHost });
		});

		having("an address")("has the address of the client", async () => {
			const response = await ask("/ip-and-url");
			const { ip } = (await response.json()) as { ip: string | null };

			const local = ["127.0.0.1", "localhost", "[::1]", "bartok.test"].includes(
				new URL(target().origin).hostname,
			);

			if (local) {
				expect(["127.0.0.1", "::1"]).toContain(ip);
			} else if (process.env.TEST_IP) {
				expect(ip).toBe(process.env.TEST_IP);
			} else {
				// Which one it is to be is not known here: `TEST_IP` says it.
				expect(isIP(ip ?? "")).not.toBe(0);
				expect(["127.0.0.1", "::1"]).not.toContain(ip);
			}
		});

		for (const [name, path, one] of [
			["an encoded slash", "/request/a%2Fb", "an encoded slash in a path"],
			[
				"an encoded percent sign",
				"/request/a%252Fb",
				"an encoded percent sign in a path",
			],
		] as const) {
			having("a path with its escapes", one)(
				`has its path in canonical form: ${name}`,
				async () => {
					const response = await ask(path);

					expect(response.status).toBe(200);
					expect(await response.json()).toMatchObject({ path });
				},
			);
		}

		test.each([
			["an encoded space", "/request/a%20b", "/request/a%20b"],
			["an encoded character", "/request/caf%C3%A9", "/request/caf%C3%A9"],
			["a lower-case escape", "/request/caf%c3%a9", "/request/caf%C3%A9"],
			["an escape of a letter", "/request/%41%7e", "/request/A~"],
		])("has its path in canonical form: %s", async (_name, asked, path) => {
			const response = await ask(asked);

			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({ path });
		});

		having("a path as it came")(
			"has its path in canonical form: a double slash",
			async () => {
				const response = await ask("/request/a//b");

				expect(response.status).toBe(200);
				expect(await response.json()).toMatchObject({ path: "/request/a//b" });
			},
		);

		having("a query as it came")(
			"has its query string as it came",
			async () => {
				const response = await ask("/request/a?x=1&y=%zz&z=a%2Fb");

				expect(await response.json()).toMatchObject({
					path: "/request/a",
					queryString: "?x=1&y=%zz&z=a%2Fb",
				});

				const parsed = await ask("/query?foo=bar");
				expect(await parsed.json()).toBe("bar");
			},
		);

		test("has its headers", async () => {
			const response = await ask("/headers", {
				headers: { "X-Test": "a value", accept: "text/x-test" },
			});

			expect(await response.json()).toMatchObject({
				"x-test": "a value",
				accept: "text/x-test",
			});
		});
	});

	describe("a response", () => {
		test("a page", async () => {
			const response = await ask("/");

			expect(response.status).toBe(200);
			expect(typeOf(response)).toBe("text/html;charset=utf-8");
			expect(await response.text()).toContain("<h1>Hello from Bartok!</h1>");
		});

		having("a length")("a text says its length", async () => {
			const response = await ask("/text", {
				// A response that is compressed on the way has another length.
				headers: { "accept-encoding": "identity" },
			});

			expect(await response.text()).toBe("Hello world!");
			expect(response.headers.get("content-length")).toBe("12");
		});

		having("a length of a HEAD")(
			"a HEAD has the length of the GET, and no body",
			async () => {
				const response = await ask("/text", {
					method: "HEAD",
					headers: { "accept-encoding": "identity" },
				});

				expect(response.status).toBe(200);
				expect(response.headers.get("content-length")).toBe("12");
				expect(await response.text()).toBe("");
			},
		);

		test("bytes", async () => {
			const response = await ask("/binary");

			expect(await response.text()).toBe(
				"This is rendered as binary with non-ASCII chars 😊",
			);
			expect(typeOf(response)).toBe("text/plain;charset=utf-8");
		});

		having("an untyped response")(
			"bytes that say no type are given none",
			async () => {
				const response = await ask("/no-type");

				expect(await response.text()).toBe("untyped");
				expect(response.headers.get("content-type")).toBeNull();
			},
		);

		test.each([
			[
				"an async iterable",
				"/bin-stream",
				"This is rendered as binary stream with non-ASCII chars 😊",
			],
			[
				"a stream of the web",
				"/web-stream",
				"This is rendered as a web stream with non-ASCII chars 😊",
			],
		])("a body that is %s", async (_name, path, expected) => {
			const response = await ask(path);

			expect(await response.text()).toBe(expected);
		});

		describe.each([
			["an async iterable", "/bin-stream"],
			["a stream of the web", "/web-stream"],
		])("a body that is %s", (_name, path) => {
			having("a response in pieces")(
				"comes while it is made, and not all at once",
				async () => {
					const response = await ask(`${path}?delay=10`, {
						headers: { "accept-encoding": "identity" },
					});

					const sizes: number[] = [];
					for await (const chunk of response.body!) {
						sizes.push(chunk.byteLength);
					}

					expect(sizes.length).toBeGreaterThan(platform.minChunks ?? 3);
				},
			);
		});

		test.each([
			["whole", "/large"],
			["in pieces", "/large-stream"],
		])("a large body %s comes as it was sent", async (_name, path) => {
			const size = MEBIBYTE + 7;
			const response = await ask(`${path}?size=${String(size)}`);
			const bytes = new Uint8Array(await response.arrayBuffer());

			expect(response.status).toBe(200);
			expect(bytes).toHaveLength(size);
			expect(Buffer.from(bytes).equals(pattern(size))).toBe(true);
		});

		test("a status", async () => {
			const response = await ask("/status");

			expect(response.status).toBe(400);
			expect(await response.text()).toBe("");
		});

		having("a status text")(
			"the usual words beside a status",
			async ({ skip }) => {
				skip(wordless(), "over HTTPS");
				const response = await ask("/status");

				expect(response.statusText).toBe("Bad Request");
			},
		);

		having("a status text of its own")(
			"words of its own beside a status",
			async ({ skip }) => {
				skip(wordless(), "over HTTPS");
				const response = await ask("/status?custom");

				expect(response.status).toBe(400);
				expect(response.statusText).toBe("Custom Status Text");
			},
		);

		test("a redirect", async () => {
			const response = await ask("/redirect", { redirect: "manual" });

			expect(response.status).toBe(302);
			expect(response.headers.get("location")).toBe("/text");
			await response.arrayBuffer();
		});

		test("a 404 for a path that no route has", async () => {
			const response = await ask("/not-found");

			expect(response.status).toBe(404);
			await response.arrayBuffer();
		});

		having("a refusal of its own")(
			"a 405 for a method that the path does not have",
			async () => {
				const response = await ask("/text", { method: "DELETE" });

				expect(response.status).toBe(405);
				expect(response.headers.get("allow")).toContain("GET");
				await response.arrayBuffer();
			},
		);

		test("a bare 500 for a handler that throws", async () => {
			const response = await ask("/throw");

			expect(response.status).toBe(500);
			expect(await response.text()).toBe("");
		});

		having("a body that is broken off")(
			"a body that fails after it began is not taken for a whole one",
			async () => {
				const response = await ask("/broken", {
					headers: { "accept-encoding": "identity" },
				});

				if (lacks("a response in pieces")) {
					// Nothing was sent yet when it failed.
					expect(response.status).toBe(500);
					expect(await response.text()).toBe("");
					return;
				}

				expect(response.status).toBe(200);
				await expect(response.text()).rejects.toThrow();
			},
		);

		(lacks("many at once") ? test.skip : test)("many at once", async () => {
			const responses = await Promise.all(
				Array.from({ length: 20 }, () => ask("/text")),
			);
			const texts = await Promise.all(
				responses.map((response) => response.text()),
			);

			expect(new Set(texts)).toEqual(new Set(["Hello world!"]));
		});
	});

	describe("files", () => {
		having("files")("a file", async () => {
			const response = await ask("/static.txt");

			expect(response.status).toBe(200);
			expect(await response.text()).toContain("This is a static file!");
			if (platform.servesFiles) {
				expect(typeOf(response)).toContain("text/plain");
			} else {
				expect(typeOf(response)).toBe("text/plain;charset=utf-8");
			}
		});

		having("files")(
			"the index of a directory whose name is not ASCII",
			async () => {
				const response = await ask("/🙂🙂🙂/");

				expect(response.status).toBe(200);
				expect(typeOf(response)).toContain("text/html");
				expect(await response.text()).toContain("🙂🙂🙂");
			},
		);
	});

	describe("the body of a request", () => {
		test("as a text", async () => {
			const body = "Hello world! 😊";
			const response = await post("/echo-text", body);

			expect(await response.text()).toBe(body);
		});

		having("a request in pieces")(
			"as a text that is sent byte by byte",
			async () => {
				const text = "Hello world! 😊";
				const bytes = new TextEncoder().encode(text);
				let at = 0;

				const response = await ask("/echo-text", {
					method: "POST",
					body: new ReadableStream<Uint8Array>({
						pull(controller) {
							if (at >= bytes.length) controller.close();
							else controller.enqueue(bytes.subarray(at, ++at));
						},
					}),
					duplex: "half",
				});

				expect(await response.text()).toBe(text);
			},
		);

		test("as bytes", async () => {
			const response = await post("/echo-bin", "ABC");

			expect(await response.text()).toBe("65, 66, 67");
		});

		test("every byte comes back as it was sent", async () => {
			const bytes = Uint8Array.from({ length: 1024 }, (_, i) => i & 0xff);
			const response = await post("/echo-bytes", bytes, {
				"content-type": "application/octet-stream",
			});

			expect(response.status).toBe(200);
			expect(
				Buffer.from(await response.arrayBuffer()).equals(Buffer.from(bytes)),
			).toBe(true);
		});

		test("a large one comes whole", async () => {
			const response = await post("/count", pattern(MEBIBYTE + 7), {
				"content-type": "application/octet-stream",
			});

			expect(await response.json()).toMatchObject({ length: MEBIBYTE + 7 });
		});

		test("as JSON, by the parser", async () => {
			const response = await post("/json", '{"a":[1,2],"b":"😊"}', {
				"content-type": "application/json",
			});

			expect(await response.json()).toEqual({ got: { a: [1, 2], b: "😊" } });
		});

		having("JSON that is no object")(
			"as JSON that is a string, by the parser",
			async () => {
				const response = await post("/json", '"😊"', {
					"content-type": "application/json",
				});

				expect(await response.json()).toEqual({ got: "😊" });
			},
		);

		test("one over the parser's limit is a 413", async () => {
			const response = await post(
				"/json-small",
				JSON.stringify(["x".repeat(40)]),
				{ "content-type": "application/json" },
			);

			expect(response.status).toBe(413);
			await response.arrayBuffer();
		});

		const expected = {
			text: "Hello world! 😊",
			file: {
				name: "file",
				filename: "hello.txt",
				contentType: "application/vnd.bartok.custom",
				body: Buffer.from(FILE).toString("base64"),
			},
		};

		test("as a form with a file", async () => {
			const response = await post("/form", form());

			expect(await response.json()).toEqual(expected);
		});

		test("as a form that is read part by part", async () => {
			const response = await post("/streaming-form", form());

			expect(await response.json()).toEqual(expected);
		});
	});

	describe("cookies", () => {
		test("are read", async () => {
			const response = await ask("/cookies/read", {
				headers: { cookie: "foo=bar; baz=qux" },
			});

			expect(await response.json()).toEqual({ foo: "bar", baz: "qux" });
		});

		test("are set, each by a header of its own", async () => {
			const response = await ask("/cookies/set");
			// A platform that writes the cookies itself has its own letters
			// for what is the same in any case.
			const rewritten = lacks("cookies as they were written");
			const cookies = response.headers
				.getSetCookie()
				.map((cookie) =>
					(rewritten ? cookie.toLowerCase() : cookie).split("; ").sort(),
				);

			expect(cookies).toEqual(
				rewritten
					? [
							["httponly", "name1=value1", "path=/", "samesite=lax", "secure"],
							[
								"max-age=60",
								"name2=value2",
								"path=/",
								"samesite=lax",
								"secure",
							],
						]
					: [
							["HttpOnly", "Path=/", "SameSite=lax", "Secure", "name1=value1"],
							[
								"Max-Age=60",
								"Path=/",
								"SameSite=lax",
								"Secure",
								"name2=value2",
							],
						],
			);
		});

		async function visitTwice(path: string) {
			const first = await ask(path);
			expect(await first.text()).toBe("You have visited this page 1 time(s).");

			const cookie = first.headers.getSetCookie()[0]!.split(";")[0]!;
			const second = await ask(path, { headers: { cookie } });
			expect(await second.text()).toBe("You have visited this page 2 time(s).");
		}

		having("encryption")("a session is kept in one, encrypted", () =>
			visitTwice("/cookies/session"),
		);

		test("a session is kept in one, signed", () =>
			visitTwice("/cookies/signed-session"));
	});

	describe("what an app is made of", () => {
		test("the typed client", async () => {
			const client = createClient<typeof app>({
				baseUrl: target().origin,
				fetch: target().fetch,
			});
			const id = fresh();

			const missing = await client.get("/notes/{id}", { params: { id } });
			expect(missing.status).toBe(404);
			if (missing.status === 404) expect(missing.body.missing).toBe(id);

			const made = await client.put("/notes/{id}", {
				params: { id },
				body: { title: "A note" },
			});
			expect(made.status).toBe(201);
			if (made.status === 201) {
				expect(made.body).toEqual({ id, title: "A note" });
			}

			if (lacks("memory")) return;

			const found = await client.get("/notes/{id}", { params: { id } });
			expect(found.status).toBe(200);
			if (found.status === 200) {
				expect(found.body).toEqual({ id, title: "A note" });
			}
		});

		test("server-sent events", async () => {
			const response = await ask("/sse");

			expect(response.status).toBe(200);
			expect(typeOf(response)).toContain("text/event-stream");
			expect(eventsOf(await response.text())).toEqual([
				{ event: "message", data: "hello" },
				{ event: "custom", data: "world", id: "1" },
				{ event: "multiline", data: "line1\nline2" },
				{ event: "done", data: "" },
			]);
		});

		test("the cache answers the second time", async () => {
			const path = `/cached/${fresh()}`;

			const first = await ask(path);
			const made = await first.text();
			expect(made).toMatch(/^call-\d+$/);
			expect(first.headers.get("x-from")).toBe("origin");
			expect(first.headers.get("x-cache-status")).toBe("MISS");

			const second = await ask(path);
			const again = await second.text();
			expect(second.headers.get("x-from")).toBe("origin");

			if (lacks("memory")) {
				// A store in memory is new for every request there.
				expect(second.headers.get("x-cache-status")).toBe("MISS");
				return;
			}

			expect(again).toBe(made);
			expect(second.headers.get("x-cache-status")).toBe("HIT");
		});

		having("a preflight of its own")(
			"CORS: a preflight is answered by the app",
			async () => {
				const preflight = await ask("/shared/hello", {
					method: "OPTIONS",
					headers: {
						origin: "https://app.example",
						"access-control-request-method": "GET",
					},
				});
				await preflight.arrayBuffer();

				expect(preflight.status).toBe(204);
				expect(preflight.headers.get("access-control-allow-origin")).toBe(
					"https://app.example",
				);
				expect(preflight.headers.get("access-control-allow-methods")).toContain(
					"GET",
				);
				expect(preflight.headers.get("access-control-max-age")).toBe("600");
			},
		);

		test("CORS: a response says who may read it", async () => {
			const allowed = await ask("/shared/hello", {
				headers: { origin: "https://app.example" },
			});
			expect(await allowed.text()).toBe("Hello, other origin");
			expect(allowed.headers.get("access-control-allow-origin")).toBe(
				"https://app.example",
			);

			const other = await ask("/shared/hello", {
				headers: { origin: "https://other.example" },
			});
			await other.arrayBuffer();
			expect(other.headers.get("access-control-allow-origin")).toBeNull();
		});

		having("memory")(
			"work that is given to waitUntil() is done behind the response",
			async () => {
				const id = fresh();
				const response = await post(`/work/${id}`, "");
				expect(response.status).toBe(204);

				for (let tries = 0; ; tries++) {
					const check = await ask(`/work/${id}`);
					const { done } = (await check.json()) as { done: boolean };
					if (done) break;

					expect(tries).toBeLessThan(20);
					await sleep(100);
				}
			},
		);
	});

	describe("a WebSocket", () => {
		// The client is the one that the runtime of the tests has.
		function connect() {
			const socket = new WebSocket(
				`${target().origin.replace(/^http/, "ws")}/ws`,
			);
			socket.binaryType = "arraybuffer";

			const got: (string | ArrayBuffer)[] = [];
			let wake: (() => void) | undefined;
			let failed = false;
			let closed: { code: number; reason: string } | undefined;

			socket.addEventListener("message", (event) => {
				got.push(event.data as string | ArrayBuffer);
				wake?.();
			});
			socket.addEventListener("error", () => {
				failed = true;
				wake?.();
			});
			socket.addEventListener("close", (event) => {
				closed = { code: event.code, reason: event.reason };
				wake?.();
			});

			// What comes next, or the word that nothing will.
			async function wait<T>(what: () => T | undefined): Promise<T> {
				const until = Date.now() + 5000;
				for (;;) {
					const found = what();
					if (found !== undefined) return found;
					if (failed) throw new Error("The connection failed");
					if (Date.now() > until) throw new Error("Nothing came in time");

					await new Promise<void>((resolve) => {
						wake = resolve;
						setTimeout(resolve, 100);
					});
				}
			}

			return {
				socket,
				next: () =>
					wait(() => got.shift() ?? (closed ? fail("closed") : undefined)),
				closed: () => wait(() => closed),
			};
		}

		function fail(why: string): never {
			throw new Error(`The connection is ${why}`);
		}

		having("WebSockets")(
			"says again what it is told, a text and bytes",
			async () => {
				const client = connect();
				try {
					expect(await client.next()).toBe("welcome");

					client.socket.send("a text, with ünicode 🙂");
					expect(await client.next()).toBe("a text, with ünicode 🙂");

					client.socket.send(new Uint8Array([0, 1, 2, 255]));
					const bytes = await client.next();
					expect(bytes).toBeInstanceOf(ArrayBuffer);
					expect([...new Uint8Array(bytes as ArrayBuffer)]).toEqual([
						0, 1, 2, 255,
					]);
				} finally {
					client.socket.close();
				}
			},
		);

		having("WebSockets")(
			"takes a message that is larger than a packet, whole",
			async () => {
				const client = connect();
				try {
					expect(await client.next()).toBe("welcome");

					const sent = pattern(200_000);
					client.socket.send(sent);
					const back = new Uint8Array((await client.next()) as ArrayBuffer);
					expect(back.byteLength).toBe(sent.byteLength);
					expect(back.every((byte, i) => byte === sent[i])).toBe(true);
				} finally {
					client.socket.close();
				}
			},
		);

		having("WebSockets")(
			"is closed by the app, with its code and its reason",
			async () => {
				const client = connect();
				expect(await client.next()).toBe("welcome");

				client.socket.send("bye");
				expect(await client.closed()).toEqual({
					code: 4001,
					reason: "asked to",
				});
			},
		);

		test("a request that asks for none is told to", async () => {
			const response = await ask("/ws");
			// The app says `upgrade: websocket` with it, which is a header of
			// one connection: it does not come through workerd.
			expect(response.status).toBe(426);
			await response.body?.cancel();
		});
	});

	describe("a client that goes away", () => {
		// What the app saw, once the body has ended or the time is up.
		async function leave() {
			const controller = new AbortController();
			// Uncompressed: what compresses in front of the app, as Miniflare
			// does, keeps the first pieces until there is more.
			const response = await ask("/abort", {
				signal: controller.signal,
				headers: { "accept-encoding": "identity" },
			});

			const reader = response.body!.getReader();
			const first = await reader.read();
			expect([...first.value!.subarray(0, 4)]).toEqual([1, 2, 3, 4]);

			controller.abort();
			// For an app without a server, where no connection is closed. It
			// is not waited for: behind some servers it does not come back.
			void reader.cancel().catch(() => {});

			let seen = { started: false, aborted: false, ended: false };
			for (let tries = 0; tries < 20 && !seen.ended; tries++) {
				await sleep(100);
				seen = (await (await ask("/abort-check")).json()) as typeof seen;
			}

			return seen;
		}

		// The app is asked what it saw while it still answers.
		(lacks("two at once")
			? test.skip
			: having("memory", "a client that leaves"))(
			"ends the body that was being sent, and aborts the signal",
			async () => {
				expect(await leave()).toEqual({
					started: true,
					aborted: true,
					ended: true,
				});
			},
		);
	});
}
