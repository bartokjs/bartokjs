// The Fastly adapter in a service that is compiled as one for Fastly
// Compute is, and run in Viceroy, the platform's local server: see
// `viceroy.ts` for what that takes, and for when these tests are skipped.
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { fastlyTools, startInViceroy, type RunningService } from "./viceroy.ts";

const tools = fastlyTools();

describe.skipIf(!tools)("the Fastly adapter in Viceroy", () => {
	let service: RunningService;
	let port: number;
	let origin: string;

	// The server that the service's proxy asks.
	let other: Server;
	let target: string;

	beforeAll(async () => {
		other = createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				setTimeout(
					() => {
						res.setHeader("content-type", "application/json");
						res.end(
							JSON.stringify({
								method: req.method,
								url: req.url,
								headers: req.headers,
								body: Buffer.concat(chunks).toString(),
							}),
						);
					},
					req.url?.endsWith("/slow") ? 1500 : 0,
				);
			});
		});
		await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
		target = `http://127.0.0.1:${String((other.address() as AddressInfo).port)}`;

		service = await startInViceroy(
			new URL("./service.ts", import.meta.url).pathname,
			tools!,
			{ other: target },
		);
		({ port, origin } = service);
	}, 120_000);

	afterAll(() => {
		service?.stop();
		other?.closeAllConnections();
		other?.close();
	});

	// What the service printed since the last call.
	async function seen(): Promise<string[]> {
		await new Promise((resolve) => setTimeout(resolve, 100));
		return service
			.printed()
			.split("\n")
			.map((line) => /seen: (.*)$/.exec(line)?.[1])
			.filter((line) => line !== undefined);
	}

	function raw(request: string): Promise<string> {
		return new Promise((resolve) => {
			const socket = connect(port, "127.0.0.1");
			let answer = "";
			socket.on("data", (chunk) => (answer += chunk.toString("latin1")));
			socket.on("close", () => resolve(answer));
			socket.on("error", () => resolve(answer));
			socket.setTimeout(2000, () => socket.destroy());
			socket.write(Buffer.from(request, "latin1"));
		});
	}

	const line = (
		method: string,
		target: string,
		headers = "Host: example.com\r\n",
	) =>
		raw(`${method} ${target} HTTP/1.1\r\n${headers}Connection: close\r\n\r\n`);
	const statusOf = (answer: string) => Number(answer.slice(9, 12));
	const jsonOf = (answer: string) =>
		JSON.parse(answer.slice(answer.indexOf("\r\n\r\n") + 4)) as Record<
			string,
			unknown
		>;

	test("a request has the parts of its line and of its connection, and no signal", async () => {
		const answer = await line("GET", "/request/a/../b/%7e?x=1");

		expect(jsonOf(answer)).toEqual({
			method: "GET",
			path: "/request/b/~",
			queryString: "?x=1",
			scheme: "http",
			rawHost: "example.com",
			url: "http://example.com/request/b/~?x=1",
			remoteAddress: "127.0.0.1",
			adapter: "fastly",
			aborted: false,
			signal: "none",
			requests: 1,
		});
	});

	test("every request finds the module as it was built", async () => {
		const first = await (await fetch(`${origin}/request`)).json();
		const second = await (await fetch(`${origin}/request`)).json();

		expect(first).toMatchObject({ requests: 1 });
		expect(second).toMatchObject({ requests: 1 });
	});

	test("the adapter has the event", async () => {
		const response = await fetch(`${origin}/own`);

		expect(await response.json()).toEqual({
			address: "127.0.0.1",
			sameRequest: true,
		});
	});

	test("a Host header that is no host does not move the path", async () => {
		const answer = await line("GET", "/request/a?x=1", "Host: evil/hello?\r\n");

		// Viceroy may refuse it by itself. What must not come is the answer of
		// the route of the header's path.
		if (statusOf(answer) === 200) {
			expect(jsonOf(answer)).toMatchObject({
				path: "/request/a",
				queryString: "?x=1",
				url: null,
			});
		} else {
			expect(answer).not.toContain("Hello");
		}
	});

	test("the scheme that an absolute target claims is not used", async () => {
		const answer = await line("GET", "https://example.com/request/a");

		if (statusOf(answer) === 200) {
			expect(jsonOf(answer)).toMatchObject({
				path: "/request/a",
				scheme: "http",
			});
		}
	});

	test("a body is parsed, limited, and read in chunks", async () => {
		const echoed = await fetch(`${origin}/echo`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ a: [1, 2] }),
		});
		expect(echoed.status).toBe(201);
		expect(await echoed.json()).toEqual({ got: { a: [1, 2] } });

		const small = await fetch(`${origin}/limited`, {
			method: "POST",
			body: "0123456789",
		});
		expect(await small.json()).toEqual({ length: 10 });

		const large = await fetch(`${origin}/limited`, {
			method: "POST",
			body: "0123456789".repeat(10),
		});
		expect(large.status).toBe(413);

		const chunked = await raw(
			`POST /limited HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n${(100).toString(16)}\r\n${"x".repeat(100)}\r\n0\r\n\r\n`,
		);
		expect(statusOf(chunked)).toBe(413);

		const chunks = await fetch(`${origin}/chunks`, {
			method: "POST",
			body: "x".repeat(70_000),
		});
		expect(await chunks.json()).toEqual({ length: 70_000 });
	});

	test("each cookie is a header of its own", async () => {
		const answer = await line("GET", "/headers");

		expect(answer).toMatch(/^set-cookie: a=1\r$/im);
		expect(answer).toMatch(/^set-cookie: b=2\r$/im);
	});

	test("an async iterable as a body is streamed, and a Fetch response is passed on", async () => {
		const streamed = await fetch(`${origin}/stream`);
		expect(await streamed.text()).toBe("one two");

		const passed = await fetch(`${origin}/fetch-response`);
		expect(passed.status).toBe(202);
		expect(await passed.text()).toBe("from fetch");
	});

	// The other server is a backend of the service, which `fastly.toml`
	// names for Viceroy.
	describe("a proxy", () => {
		interface Echo {
			method: string;
			url: string;
			headers: Record<string, string | undefined>;
			body: string;
		}

		test("passes a request on to a backend, and to a server that is no backend by name", async () => {
			const named = await fetch(`${origin}/proxy/echo?page=2`, {
				method: "POST",
				headers: { "x-mine": "1" },
				body: "hello there",
			});
			expect(named.status).toBe(200);
			const echo = (await named.json()) as Echo;
			expect(echo.method).toBe("POST");
			expect(echo.url).toBe("/proxy/echo?page=2");
			expect(echo.body).toBe("hello there");
			expect(echo.headers["x-mine"]).toBe("1");
			// The host of the URL that the proxy was made with.
			expect(echo.headers.host).toBe("other.test");
			expect(echo.headers["x-forwarded-for"]).toBe("127.0.0.1");
			expect(echo.headers["x-forwarded-host"]).toBe(
				`127.0.0.1:${String(port)}`,
			);
			expect(echo.headers["x-forwarded-proto"]).toBe("http");

			const unnamed = await fetch(`${origin}/proxy-unnamed/echo`, {
				headers: { "x-target": target },
			});
			expect(unnamed.status).toBe(200);
			expect(((await unnamed.json()) as Echo).url).toBe("/proxy-unnamed/echo");
		});

		// The platform has no `AbortController`, and its `fetch` listens to
		// none that a polyfill made: the proxy keeps the time by itself.
		test("keeps its time limit, with no `AbortController` and with a polyfill of one", async () => {
			for (const headers of [{}, { "x-polyfill": "1" }] as Record<
				string,
				string
			>[]) {
				const inTime = await fetch(`${origin}/proxy-in-time/echo`, { headers });
				expect(inTime.status).toBe(200);
				expect(((await inTime.json()) as Echo).url).toBe("/proxy-in-time/echo");

				const began = Date.now();
				const late = await fetch(`${origin}/proxy-in-time/slow`, { headers });
				expect(late.status).toBe(504);
				expect(await late.text()).toBe("");
				// The limit is 300 ms, and the other server takes 1500.
				expect(Date.now() - began).toBeLessThan(1200);
			}
			expect((await seen()).join("\n")).toContain("did not start its response");
		});
	});

	describe("without an `AbortController`, which the platform has none of", () => {
		const polyfilled = { headers: { "x-polyfill": "1" } };
		const TWO = "data: one\n\nevent: last\ndata: two\n\n";

		test("there is none, unless the service brings one", async () => {
			expect(await fetch(`${origin}/controller`).then((r) => r.text())).toBe(
				"undefined",
			);
			expect(
				await fetch(`${origin}/controller`, polyfilled).then((r) => r.text()),
			).toBe("function");
		});

		test("events are sent, from a source and from an iterable", async () => {
			// An iterable's stream begins with a comment, so that the client
			// has something before the first event is there.
			for (const [path, body] of [
				["/events", TWO],
				["/events-iterable", ":\n\n" + TWO],
			] as const) {
				const response = await fetch(origin + path);
				expect(response.status).toBe(200);
				expect(response.headers.get("content-type")).toBe("text/event-stream");
				expect(await response.text()).toBe(body);
			}
		});

		test("events from a function, which is given a signal, need one", async () => {
			const without = await fetch(`${origin}/events-function`);
			expect(await without.text()).not.toContain("data: false");

			const withOne = await fetch(`${origin}/events-function`, polyfilled);
			expect(withOne.status).toBe(200);
			expect(await withOne.text()).toBe(":\n\ndata: false\n\n");
		});

		test("a request has its time, and the signal of it needs one", async () => {
			// The time itself is a timer.
			expect((await fetch(`${origin}/timeout-late`)).status).toBe(503);

			expect((await fetch(`${origin}/timeout-signal`)).status).toBe(500);
			const signal = await fetch(`${origin}/timeout-signal`, polyfilled);
			expect(signal.status).toBe(200);
			expect(await signal.json()).toEqual({ aborted: false, ms: 1000 });
		});
	});

	test("a HEAD has the length of the GET and no body", async () => {
		const answer = await line("HEAD", "/hello");

		expect(statusOf(answer)).toBe(200);
		expect(answer).toMatch(/^content-length: 5\r$/im);
		expect(answer.endsWith("\r\n\r\n")).toBe(true);
	});

	test("a body that fails before its first chunk is a bare 500, and is reported", async () => {
		await seen();
		const response = await fetch(`${origin}/fails-first`);

		expect(response.status).toBe(500);
		expect(await response.text()).toBe("");
		expect(await seen()).toEqual([
			"reported: Error: failed before the first chunk",
		]);
	});

	test("an error in a handler is the composer's 500, and goes to the handler's callback", async () => {
		await seen();
		const response = await fetch(`${origin}/throws`);

		expect(response.status).toBe(500);
		expect(await seen()).toEqual(["in the run: Error: thrown by the route"]);
	});

	test("`waitUntil()` is the event's: the work goes on after the response, and what it fails with is reported", async () => {
		await seen();
		const response = await fetch(`${origin}/wait-until`);

		expect(response.status).toBe(204);

		// However long the work takes on a machine that is busy.
		const lines: string[] = [];
		for (let tries = 0; lines.length < 2 && tries < 50; tries++) {
			lines.push(...(await seen()));
		}
		expect(lines.sort()).toEqual([
			"reported: Error: background work failed",
			"the work after the response is done",
		]);
	});

	test("`waitUntil()` is taken while the response is made and while its body is sent, and thrown back after that", async () => {
		const collect = async (count: number) => {
			const lines: string[] = [];
			for (let tries = 0; lines.length < count && tries < 50; tries++) {
				lines.push(...(await seen()));
			}
			return lines;
		};

		await seen();
		expect((await fetch(`${origin}/wait-until/after-await`)).status).toBe(204);
		expect(await collect(1)).toEqual([
			"the work that began after an await is done",
		]);

		const streamed = await fetch(`${origin}/wait-until/in-a-body`);
		expect(await streamed.text()).toBe("onetwo");
		expect(await collect(1)).toEqual(["the work that began in a body is done"]);

		// What outlived a response that was whole, with nothing that holds
		// it: the platform's event is no longer active, and says so. Viceroy
		// runs the timer; a worker of Cloudflare would not.
		expect((await fetch(`${origin}/wait-until/late`)).status).toBe(204);
		expect(await collect(1)).toEqual([
			"late: Error: FetchEvent#waitUntil called on inactive event",
		]);
	});
});
