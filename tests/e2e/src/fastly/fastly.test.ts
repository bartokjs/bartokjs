// The Fastly adapter in a service that is compiled as one for Fastly
// Compute is, and run in Viceroy, the platform's local server.
//
// It needs two things that are not installed here, and is skipped without
// them. They are named in the environment variable `BARTOK_TEST_FASTLY`, as
// JSON: `{ "viceroy": "<the path of the viceroy binary>", "compiler":
// "<the path of dist/cli/js-compute-runtime-cli.js of @fastly/js-compute>" }`.
//
// Viceroy is not Fastly's edge: what stands in front of a service that is
// deployed is not here.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { rolldown } from "rolldown";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const tools = process.env.BARTOK_TEST_FASTLY
	? (JSON.parse(process.env.BARTOK_TEST_FASTLY) as {
			viceroy: string;
			compiler: string;
		})
	: undefined;

describe.skipIf(!tools)("the Fastly adapter in Viceroy", () => {
	let dir: string;
	let viceroy: ChildProcess;
	let port: number;
	let origin: string;
	let output = "";

	beforeAll(async () => {
		dir = mkdtempSync(join(tmpdir(), "bartok-fastly-"));

		const bundle = await rolldown({
			input: new URL("./service.ts", import.meta.url).pathname,
			platform: "neutral",
			logLevel: "silent",
		});
		const { output: chunks } = await bundle.generate({
			format: "esm",
			codeSplitting: false,
		});
		await bundle.close();
		writeFileSync(join(dir, "service.js"), chunks[0].code);

		await promisify(execFile)(process.execPath, [
			tools!.compiler,
			join(dir, "service.js"),
			join(dir, "service.wasm"),
		]);

		port = await new Promise<number>((resolve) => {
			const probe = createServer().listen(0, "127.0.0.1", () => {
				const free = (probe.address() as { port: number }).port;
				probe.close(() => resolve(free));
			});
		});
		origin = `http://127.0.0.1:${port}`;

		viceroy = spawn(
			tools!.viceroy,
			[
				"serve",
				join(dir, "service.wasm"),
				"--addr",
				`127.0.0.1:${port}`,
				"--log-stdout",
				"--log-stderr",
			],
			{ stdio: ["ignore", "pipe", "pipe"] },
		);
		viceroy.stdout!.on("data", (chunk: Buffer) => (output += chunk.toString()));
		viceroy.stderr!.on("data", (chunk: Buffer) => (output += chunk.toString()));

		for (let tries = 0; ; tries++) {
			try {
				await fetch(`${origin}/hello`);
				break;
			} catch (error) {
				if (tries === 100) throw error;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
		}
	}, 120_000);

	afterAll(() => {
		viceroy?.kill();
		if (dir) rmSync(dir, { recursive: true });
	});

	// What the service printed since the last call.
	async function seen(): Promise<string[]> {
		await new Promise((resolve) => setTimeout(resolve, 100));
		const lines = output
			.split("\n")
			.map((line) => /seen: (.*)$/.exec(line)?.[1])
			.filter((line) => line !== undefined);
		output = "";
		return lines;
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
		expect((await seen()).sort()).toEqual([
			"reported: Error: background work failed",
			"the work after the response is done",
		]);
	});
});
